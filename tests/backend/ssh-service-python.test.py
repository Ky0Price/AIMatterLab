"""Isolated Linux transport/cache fixtures; no SSH, model, engine or real jobs."""
import base64
import copy
import gzip
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import select
import signal
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

REPO = Path(__file__).resolve().parents[2]
WORKER = REPO / 'backend/worker'
TRANSPORT = REPO / 'desktop/platform/terminal-service/python'
sys.path.insert(0, str(WORKER))
from runtime_resources import worker_files, runtime_identity

spec = importlib.util.spec_from_file_location('studio_transport_v2', TRANSPORT / 'bridge.py')
bridge = importlib.util.module_from_spec(spec); spec.loader.exec_module(bridge)
NONCE = 'a' * 64
PREFIX = '__STUDIO_SERVICE_V1__:' + NONCE + ':'


def bundle(port=23456, worker=WORKER, *, profile_id='owned-v2-fixture', transport=TRANSPORT, overrides=None, workspace=None):
    files = {name: (worker / name).read_bytes() for name in worker_files(worker)}
    files.update(overrides or {})
    value = {'schema_version': 1, 'profile_id': profile_id, 'port': port,
             'expected_runtime_id': bridge.digest_files(files)[:20],
             'files': [{'path': name, 'size': len(content), 'sha256': hashlib.sha256(content).hexdigest(),
                        'base64': base64.b64encode(content).decode()} for name, content in files.items()]}
    if workspace is not None:
        value['workspace_root'] = str(workspace)
    raw = json.dumps(value, separators=(',', ':')).encode(); packed = gzip.compress(raw)
    source = (transport / 'bridge.py').read_bytes()
    if transport == TRANSPORT:
        source = (WORKER / 'studio_worker/workspace/physical_service.py').read_bytes() + b'\n' + source
    hello = {'schema_version': 2, 'profile_id': value['profile_id'], 'port': port,
             'expected_runtime_id': value['expected_runtime_id'], 'worker_manifest_sha256': bridge.digest_files(files),
             'transport_sha256': hashlib.sha256(source).hexdigest(), 'transport_size': len(source),
             'worker_gzip_size': len(packed), 'worker_gzip_sha256': hashlib.sha256(packed).hexdigest(),
             'worker_size': len(raw), 'worker_sha256': hashlib.sha256(raw).hexdigest()}
    if workspace is not None:
        hello['workspace_root'] = str(workspace)
    return hello, source, packed, value, files


def frame(kind, identifier, value):
    return (PREFIX + kind + ':' + str(identifier) + ':' + base64.b64encode(json.dumps(value).encode()).decode() + '\n').encode()


def decode(line):
    text = line.decode().rstrip('\r\n')
    if not text.startswith(PREFIX):
        raise AssertionError('Unexpected public output: ' + text[:80])
    kind, identifier, value = text[len(PREFIX):].split(':')
    return kind, identifier, json.loads(base64.b64decode(value, validate=True))


def reuse_guard(path):
    """Watch the real child without replacing its helper, HTTP, cache or worker."""
    return '''import sys
_reuse_guard_path = %r
with open(_reuse_guard_path, 'w') as _guard_file:
    _guard_file.write('active\\n')
def _reuse_forbidden(kind):
    with open(_reuse_guard_path, 'a') as _guard_file:
        _guard_file.write(kind + '\\n')
    raise RuntimeError('Reuse must not stage or launch a worker')
def _reuse_profile(frame, event, arg):
    if event == 'call' and frame.f_code.co_name in ('stage_runtime', 'health_checked', 'start_worker'):
        _reuse_forbidden(frame.f_code.co_name)
def _reuse_audit(event, args):
    if event in ('subprocess.Popen', 'os.system', 'os.posix_spawn', 'os.fork'):
        _reuse_forbidden(event)
sys.setprofile(_reuse_profile)
sys.addaudithook(_reuse_audit)
''' % str(path)


def cache_evidence(root):
    paths = [root / 'ssh-service.json', root / 'connection.json']
    paths.extend(item for item in (root / 'runtimes').rglob('*') if item.is_file())
    return {str(item.relative_to(root)): (item.stat().st_ino, item.stat().st_mtime_ns,
             item.stat().st_mode, hashlib.sha256(item.read_bytes()).hexdigest()) for item in paths if item.exists()}


class Client:
    def __init__(self, home, hello, source, packed, prefix='', *, transport=TRANSPORT, v1=False):
        self.hello, self.source, self.packed, self.wire, self.uploads = hello, source, packed, [], []
        environment = os.environ.copy()
        environment.update(HOME=str(home), PYTHONDONTWRITEBYTECODE='1')
        environment.pop('SSH_AUTH_SOCK', None)
        loader = WORKER / 'ssh_service_bootstrap.py' if v1 else transport / 'bootstrap.py'
        self.process = subprocess.Popen([sys.executable, '-I', '-u', '-c', prefix + loader.read_text(), NONCE],
                                        cwd=str(home), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=environment, bufsize=0)

    def read(self):
        ready, _, _ = select.select([self.process.stdout], [], [], 35)
        if not ready:
            raise AssertionError('Owned transport fixture timed out')
        line = self.process.stdout.readline(); self.wire.append(line)
        if not line:
            raise AssertionError('Owned transport exited before frame')
        return decode(line)

    def send(self, kind, identifier, value):
        self.process.stdin.write(frame(kind, identifier, value)); self.process.stdin.flush()

    def upload(self, raw, ending, metadata):
        self.uploads.append((ending, len(raw)))
        for index, at in enumerate(range(0, len(raw), 2048)):
            self.send('INSTALL', index, {'chunk': base64.b64encode(raw[at:at + 2048]).decode()})
            if self.read() != ('ACK', str(index), {'accepted': index}):
                raise AssertionError('Non-contiguous install acknowledgment')
        self.send(ending, '-', metadata)

    def start(self):
        first = self.read()
        if first[0] != 'BOOTSTRAP_READY':
            return first
        assert first[2]['protocol'] == 2
        self.send('HELLO', '-', self.hello); fragments = bytearray(); self.receipts = []
        while True:
            kind, identifier, value = self.read(); self.receipts.append((kind, value))
            if kind == 'TRANSPORT_NEEDED':
                self.upload(self.source, 'TRANSPORT_END', {'size': len(self.source), 'sha256': self.hello['transport_sha256']})
            elif kind == 'WORKER_NEEDED':
                self.upload(self.packed, 'INSTALL_END', {'encoding': 'gzip', 'size': len(self.packed), 'sha256': self.hello['worker_gzip_sha256'],
                                                       'uncompressed_size': self.hello['worker_size'], 'uncompressed_sha256': self.hello['worker_sha256']})
            elif kind == 'FRAGMENT':
                assert value['kind'] == 'READY' and value['index'] * 96 == len(fragments)
                fragments.extend(base64.b64decode(value['chunk']))
                if value['last']:
                    return json.loads(fragments)
            elif kind == 'ERROR':
                return kind, identifier, value

    def start_v1(self, payload):
        assert self.read() == ('BOOTSTRAP_READY', '-', {'protocol':1})
        raw = json.dumps(payload, separators=(',', ':')).encode()
        self.upload(raw, 'INSTALL_END', {'size':len(raw), 'sha256':hashlib.sha256(raw).hexdigest()})
        fragments = bytearray()
        while True:
            kind, _, value = self.read()
            if kind == 'ERROR':
                return value
            assert kind == 'FRAGMENT' and value['kind'] == 'READY' and value['index'] * 96 == len(fragments)
            fragments.extend(base64.b64decode(value['chunk']))
            if value['last']:
                return json.loads(fragments)

    def request(self, target, data=None, mcp=False):
        self.send('REQUEST', 'request-' + str(len(self.wire)), {'method': 'POST' if data is not None else 'GET', 'target': target,
                                                              'mcp': mcp, **({'data': data} if data is not None else {})})
        result = bytearray(); compressed = None
        while True:
            kind, _, value = self.read()
            if kind == 'COMPRESSED_BEGIN':
                assert self.hello.get('response_encoding') == 'gzip-fragments-v1'
                compressed = value
                continue
            assert kind == ('COMPRESSED_FRAGMENT' if compressed else 'FRAGMENT') and value['kind'] == 'RESPONSE'
            assert value['index'] * 96 == len(result)
            result.extend(base64.b64decode(value['chunk']))
            if value['last']:
                if compressed:
                    assert len(result) == compressed['compressedBytes']
                    assert hashlib.sha256(result).hexdigest() == compressed['sha256']
                    result = gzip.decompress(result)
                    assert len(result) == compressed['uncompressedBytes']
                return json.loads(result)

    def stop(self):
        self.send('STOP', 'owned-stop', {})
        assert self.read() == ('STOPPED', 'owned-stop', {})
        self.finish()

    def finish(self):
        self.process.wait(timeout=5)
        assert self.process.stdout.read() == b''
        assert self.process.stderr.read() == b''
        self.process.stdin.close(); self.process.stdout.close(); self.process.stderr.close()

    def dispose(self):
        if self.process.poll() is None:
            self.process.kill(); self.process.wait(timeout=5)
        for stream in (self.process.stdin, self.process.stdout, self.process.stderr):
            stream.close()


@unittest.skipUnless(os.name == 'posix', 'Linux process/socket and terminal identities')
class TransportTests(unittest.TestCase):
    def test_physical_workspace_concurrent_ssh_transports_and_occupied_port(self):
        from concurrent.futures import ThreadPoolExecutor
        import pwd
        from studio_worker.workspace.service_authority import claim_workspace_owner, workspace_owner
        from studio_worker.workspace.service_discovery import physical_namespace
        identity = {'account':pwd.getpwuid(os.getuid()).pw_name, 'uid':os.getuid(),
                    'machineId':Path('/etc/machine-id').read_text().strip(), 'hostname':socket.gethostname()}
        with tempfile.TemporaryDirectory(prefix='aimatterlab-physical-transports-') as directory:
            home = Path(directory)
            with socket.socket() as available:
                available.bind(('127.0.0.1', 0))
                preferred = available.getsockname()[1]
            clients, roots, observed = [], [], []
            try:
                for label in ('alpha','beta'):
                    workspace = home / label
                    workspace.mkdir()
                    namespace = physical_namespace(workspace, identity)
                    root = workspace / '.aimatterlab/job-service'
                    roots.append(root)
                    claim_workspace_owner(workspace, workspace_owner(namespace, str(root), identity))
                    overrides = {}
                    if label == 'beta':
                        # A reassigned port stays reserved while the second controller initializes its store.
                        server = 'studio_worker/transport/server.py'
                        content = (WORKER / server).read_bytes()
                        start = b'    service = Service(root,'
                        self.assertIn(start, content)
                        overrides[server] = content.replace(start, b'    __import__("time").sleep(0.8)\n' + start, 1)
                    hello, source, packed, payload, _ = bundle(preferred, profile_id=namespace, workspace=workspace,
                                                               overrides=overrides)
                    modern = Client(home, hello, source, packed)
                    clients.append(modern)
                    if label == 'alpha':
                        original = Client(home, hello, source, packed, v1=True)
                        clients.append(original)
                        with ThreadPoolExecutor(2) as executor:
                            attempts = [executor.submit(modern.start), executor.submit(original.start_v1, payload)]
                            current, old = [attempt.result() for attempt in attempts]
                        self.assertIsInstance(old, dict)
                        self.assertEqual(old['root'],str(root), old)
                        self.assertEqual(old['port'],current['port'])
                    else:
                        current = modern.start()
                    self.assertIsInstance(current, dict, current)
                    observed.append(current)
                    self.assertEqual(current['root'], str(root))
                    self.assertEqual(Path(current['runtime']).parent, root / 'runtimes')
                    self.assertEqual(len(self.owned_workers(root,current['port'])), 1)
                    with sqlite3.connect((root/'worker.sqlite').as_uri()+'?mode=rw',uri=True) as db:
                        db.execute('INSERT INTO runs VALUES(?,?,?,?,?)', ('same-id','project','intent','hash',
                            json.dumps({'id':'same-id','name':label,'status':'succeeded'})))
                    self.assertEqual(modern.request('/api/runs')['data'][0]['name'],label)
                self.assertNotEqual(observed[0]['port'], observed[1]['port'])
                self.assertEqual(clients[0].request('/api/runs')['data'][0]['name'],'alpha')
                self.assertFalse((home/'.local/state/gpu-sampling-studio/ssh-services').exists())
            finally:
                for client in clients:
                    client.dispose()
                for root in roots:
                    marker = root / 'ssh-service.json'
                    if marker.exists() and 'port' in (value := json.loads(marker.read_bytes())):
                        self.stop_workers(root, value['port'])

    def test_missing_tracking_record_defers_only_its_source_on_the_cleanup_tick(self):
        from contextlib import ExitStack, closing
        from types import SimpleNamespace
        from unittest.mock import Mock
        from studio_worker.infrastructure.store import Store
        from studio_worker.workspace.migrated_jobs import MigratedJobs

        with tempfile.TemporaryDirectory(prefix='aimatterlab-missing-retired-job-') as temporary, ExitStack() as scope:
            workspaces = MigratedJobs.__new__(MigratedJobs)
            workspaces.record = {'token':'a'*64}
            workspaces.verify_owner = Mock()
            workspaces.sources = []
            for name in ('missing-job','finished'):
                root = Path(temporary)/name
                root.mkdir()
                store = Store(root)
                scope.enter_context(closing(store.db))
                workspaces.sources.append(SimpleNamespace(root=root,store=store,clusters=Mock(),record=workspaces.record,
                    losses={('cluster-run','missing'):'missing tracking'} if name=='missing-job' else {},cleanup_complete=False))
            missing, finished = workspaces.sources
            with patch('studio_worker.workspace.migrated_jobs.clean_retired_registration',return_value=True) as registrations, \
                 patch('studio_worker.workspace.migrated_jobs.clean_retired_programs',return_value=True) as programs:
                workspaces.tick()
                self.assertFalse(missing.cleanup_complete)
                self.assertTrue(finished.cleanup_complete)
                registrations.assert_called_once_with(finished.root,workspaces.record,finished.store.db)
                programs.assert_called_once_with(finished.root,workspaces.record['token'])

    def test_interrupted_retired_program_cleanup_resumes_without_removing_unowned_files(self):
        from ssh_service_bridge import stage_runtime
        from studio_worker.workspace.retired_programs import clean_retired_programs

        with tempfile.TemporaryDirectory(prefix='aimatterlab-retired-program-retry-') as home:
            files = {'bootstrap.py':b'# program\n','studio_worker/module.py':b'# worker\n'}
            build_id = bridge.digest_files(files)[:20]
            root, build = stage_runtime({'expected_runtime_id':build_id,'profile_id':'source'},files,home)
            operator_file = build/'operator-note.txt'
            operator_file.write_text('keep\n')
            historical = root/'job-receipt.json'
            historical.write_bytes(b'{"job_id":"8122"}\n')
            rename = os.rename

            def interrupt(name,destination,**kwargs):
                if name == 'module.py' and kwargs.get('src_dir_fd') is not None:
                    raise OSError('fixture shutdown before final module')
                return rename(name,destination,**kwargs)

            token = 'c'*64
            with patch('studio_worker.workspace.retired_programs.os.rename',side_effect=interrupt):
                self.assertFalse(clean_retired_programs(root,token))
            self.assertFalse((build/'bootstrap.py').exists())
            self.assertTrue((build/'studio_worker/module.py').exists())
            self.assertTrue(clean_retired_programs(root,token))
            self.assertTrue(clean_retired_programs(root,token))
            self.assertEqual(list(build.iterdir()),[operator_file])
            self.assertEqual(operator_file.read_text(),'keep\n')
            self.assertEqual(historical.read_bytes(),b'{"job_id":"8122"}\n')

    def test_retired_cleanup_preserves_a_file_replaced_after_inventory(self):
        from ssh_service_bridge import stage_runtime
        from studio_worker.workspace.retired_programs import clean_retired_programs

        with tempfile.TemporaryDirectory(prefix='aimatterlab-retired-program-replacement-') as home:
            files = {'studio_worker/module.py':b'# installed module\n'}
            build_id = bridge.digest_files(files)[:20]
            root, build = stage_runtime({'expected_runtime_id':build_id,'profile_id':'source'},files,home)
            module = build/'studio_worker/module.py'
            receipt = module.with_name('operator-content.txt')
            receipt.write_text('keep original operator data\n')
            rename = os.rename

            def replace_then_rename(name,destination,**kwargs):
                if name == module.name and receipt.exists():
                    os.replace(receipt,module)
                return rename(name,destination,**kwargs)

            with patch('studio_worker.workspace.retired_programs.os.rename',side_effect=replace_then_rename):
                clean_retired_programs(root,'d'*64)
            self.assertFalse(receipt.exists())
            self.assertEqual(module.read_text(),'keep original operator data\n')
            clean_retired_programs(root,'d'*64)
            self.assertEqual(module.read_text(),'keep original operator data\n')

    def test_a_new_worker_policy_is_distinct_from_a_wrong_remote_identity(self):
        root = Path('/owned/fixture')
        runtime = root / 'runtimes' / ('a' * 20)
        value = {'name':'gpu-sampling-studio', 'root':str(root), 'runtime':str(runtime),
                 'worker_role':'ssh-login-service', 'execution_policy':'desktop-review-v2'}
        for observed, expected in [(value, 'worker_protocol_incompatible'), ({**value, 'root':'/other'}, 'worker_health_invalid')]:
            with self.assertRaises(bridge.Failure) as error:
                bridge.verified_health(observed, root, runtime)
            self.assertEqual(error.exception.code, expected)

    def test_upgrade_startup_failure_preserves_the_original_scope_for_a_safe_retry(self):
        from contextlib import closing
        from studio_worker.infrastructure.upgrade_inventory import read_upgrade_inventory

        target_path = 'studio_worker/transport/server.py'
        target_source = (WORKER / target_path).read_bytes()
        for cause in ('log', 'candidate', 'after-handoff'):
            with self.subTest(cause=cause), tempfile.TemporaryDirectory(prefix='studio-upgrade-start-fault-') as home:
                with socket.socket() as probe:
                    probe.bind(('127.0.0.1', 0))
                    port = probe.getsockname()[1]
                released = Path(os.environ.get('STUDIO_TEST_RELEASED_031_WORKER', WORKER))
                old, source, old_packed, _, _ = bundle(port, released)
                if cause == 'after-handoff':
                    at = b'            finish_reviewed_update(service.store, WORKER_ROOT.name, port)\n'
                    fault = at + (b"            if (root / 'fixture-startup-failure').is_file():\n"
                                  b"                raise OSError('fixture startup I/O failure after the handoff')\n")
                else:
                    at = b'    if listener_fd is None:\n'
                    fault = (b"    if (root / 'fixture-startup-failure').is_file():\n"
                             b"        raise OSError('fixture startup I/O failure')\n") + at
                self.assertIn(at, target_source.replace(b'\r\n', b'\n'))
                patched = target_source.replace(b'\r\n', b'\n').replace(at, fault, 1)
                candidate, _, packed, _, _ = bundle(port, overrides={target_path: patched})
                root = Path(home) / '.local/state/gpu-sampling-studio/ssh-services' / old['profile_id']
                leader = Client(home, old, source, old_packed)
                clients = [leader]
                runtime_id = old['expected_runtime_id']
                last_record = {'id': 'fixture-job', 'status': 'succeeded', 'tracking_schema': 2, 'job_id': '804',
                               'cluster_snapshot': {'id': 'fixture-cluster'}, 'exit': {'exit_code': 0}}
                record_bytes = json.dumps(last_record)

                def current_jobs():
                    with closing(sqlite3.connect(root / 'worker.sqlite')) as db:
                        records = db.execute("SELECT data FROM objects WHERE kind='cluster-run'").fetchall()
                        return records, db.execute('PRAGMA user_version').fetchone()[0]

                try:
                    self.assertEqual(leader.start()['runtime_id'], runtime_id)
                    old_workers = self.owned_workers(root, port)
                    authority = json.loads((root / 'ssh-service.json').read_text())
                    tokens = (root / 'connection.json').read_bytes()
                    with closing(sqlite3.connect(root / 'worker.sqlite')) as db, db:
                        db.execute('INSERT INTO objects VALUES(?,?,?)', ('cluster-run', last_record['id'], record_bytes))
                    original = current_jobs()
                    observed = read_upgrade_inventory(root, 1, runtime_id, port)
                    self.assertEqual(observed['lostCount'], 1)
                    proof = {'source_root': str(root), 'source_port': port, 'source_runtime_id': runtime_id,
                             'target_runtime_id': candidate['expected_runtime_id'], 'fingerprint': observed['fingerprint']}
                    if cause == 'log':
                        unavailable = root / 'service.log'
                        unavailable.unlink()
                        unavailable.mkdir()
                    else:
                        unavailable = root / 'fixture-startup-failure'
                        unavailable.touch()

                    failed = Client(home, {**candidate, 'update_review': proof}, source, packed)
                    clients.append(failed)
                    self.assertEqual(failed.start()[2]['code'], 'worker_start_failed')
                    self.assertEqual(failed.read(), ('EXITED', '-', {'reason': 'failed'}))
                    failed.finish()
                    self.assertEqual((root / 'connection.json').read_bytes(), tokens)
                    if cause == 'after-handoff':
                        self.assertEqual(json.loads((root / 'ssh-service.json').read_text())['runtime_id'],
                                         candidate['expected_runtime_id'])
                        records, _ = current_jobs()
                        self.assertEqual(json.loads(records[0][0])['status'], 'tracking_interrupted')
                        with closing(sqlite3.connect(root / 'worker.sqlite')) as db:
                            self.assertEqual(db.execute('SELECT last_data FROM interrupted_job_tracking').fetchone()[0],
                                             record_bytes)
                    else:
                        self.assertEqual(current_jobs(), original)
                        self.assertEqual(json.loads((root / 'ssh-service.json').read_text()), authority)
                        self.assertEqual(read_upgrade_inventory(root, 1, runtime_id, port), observed)
                    if cause == 'log':
                        self.assertEqual(self.owned_workers(root, port), old_workers)
                        self.assertEqual(leader.request('/api/health')['data']['runtime_id'], runtime_id)
                        unavailable.rmdir()
                    else:
                        self.assertEqual(self.owned_workers(root, port), [])
                        unavailable.unlink()

                    retry = ({**candidate, 'reuse_only': True, 'start_cached': True} if cause == 'after-handoff'
                             else {**candidate, 'update_review': proof})
                    retried = Client(home, retry, source, packed)
                    clients.append(retried)
                    retry_result = retried.start()
                    self.assertIsInstance(retry_result, dict, retry_result)
                    self.assertEqual(retry_result['runtime_id'], candidate['expected_runtime_id'])
                    self.assertEqual(len(self.owned_workers(root, port)), 1)
                    receipt = retried.request('/api/cluster-runs')['data'][0]
                    self.assertEqual((receipt['status'], receipt['job_id'], receipt['exit']),
                                     ('tracking_interrupted', '804', {'exit_code': 0}))
                    retried.stop()
                finally:
                    for client in clients:
                        client.dispose()
                    self.stop_workers(root, port)

    @unittest.skipUnless(os.environ.get('STUDIO_TEST_RELEASED_031_WORKER'), 'Extracted 0.3.1 worker required')
    def test_reviewed_upgrade_of_released_worker_preserves_original_job_receipts(self):
        from contextlib import closing
        from studio_worker.infrastructure.upgrade_inventory import read_upgrade_inventory

        released = Path(os.environ['STUDIO_TEST_RELEASED_031_WORKER'])
        target = '/api/maintenance/upgrade-inventory'
        for level in ('ready', 'warning', 'danger', 'partial-loss'):
            with self.subTest(level=level), tempfile.TemporaryDirectory(prefix='studio-reviewed-upgrade-') as folder:
                home = Path(folder)
                with socket.socket() as probe:
                    probe.bind(('127.0.0.1', 0))
                    port = probe.getsockname()[1]
                previous, source, old_packed, _, _ = bundle(port, released)
                self.assertEqual(previous['worker_manifest_sha256'], '3c35ce52a8a48d0af4214401b2b0c4e48bcc4a8309c9fa166ac8949cda1a7d81')
                candidate, _, packed, _, _ = bundle(port)
                root = home / '.local/state/gpu-sampling-studio/ssh-services' / previous['profile_id']
                old = Client(folder, previous, source, old_packed)
                clients = [old]

                def request(client, route, data=None):
                    reply = client.request(route, data)
                    self.assertEqual(reply['status'], 200, reply)
                    return reply['data']

                def approve(observed):
                    proof = {'source_root': str(root), 'source_port': port, 'source_runtime_id': previous['expected_runtime_id'],
                             'target_runtime_id': candidate['expected_runtime_id'], 'fingerprint': observed['fingerprint']}
                    connection = Client(folder, {**candidate, 'update_review': proof}, source, packed)
                    clients.append(connection)
                    return connection

                try:
                    self.assertEqual(old.start()['worker_package_version'], '0.13.0')
                    old_workers = self.owned_workers(root, port)
                    self.assertEqual(len(old_workers), 1)
                    credentials = (root / 'connection.json').read_bytes()
                    self.assertEqual(old.request(target), {'status': 400, 'data': {'error': 'Unknown route'}})
                    scheduler_root = home / 'scheduler'
                    scheduler_root.mkdir()
                    inputs = home / 'input'; inputs.mkdir()
                    (inputs / 'run.py').write_text('pass\n')
                    scheduler = request(old, '/api/ssh-service/scheduler', {
                        'name': 'Fixture scheduler', 'scheduler': 'slurm', 'queue': 'fixture', 'remote_root': str(scheduler_root),
                        'read_roots': [], 'limits': {'cpus': 2, 'gpus': 0, 'memory_mb': 2048},
                        'environment': {'executables': {'python': sys.executable}}})
                    project = request(old, '/api/projects', {'name': 'Source project', 'policy': {
                        'input_roots': [str(inputs)], 'clusters': [scheduler['id']]}})

                    def prepare(label):
                        return request(old, '/api/cluster/prepare', {'spec': {'name': label, 'idempotency_key': label,
                            'project_id': project['id'], 'cluster_id': scheduler['id'], 'engine': 'pydyn.md',
                            'inputs': {'run.py': str(inputs / 'run.py')}, 'parameters': {}, 'gpu': 0, 'max_seconds': 60,
                            'resources': {'cpus': 1, 'gpus': 0, 'memory_mb': 1024, 'queue': 'fixture'}}})

                    def fixture_receipt(run, **changes):
                        # Model scheduler evidence in the released worker's real store and original input snapshot.
                        with closing(sqlite3.connect(root / 'worker.sqlite')) as db, db:
                            raw = db.execute("SELECT data FROM objects WHERE kind='cluster-run' AND id=?", (run['id'],)).fetchone()[0]
                            record = {**json.loads(raw), **changes}
                            stored = json.dumps(record, separators=(',', ':'))
                            db.execute("UPDATE objects SET data=? WHERE kind='cluster-run' AND id=?", (stored, run['id']))
                            return stored

                    def inventory():
                        return read_upgrade_inventory(root, 1, previous['expected_runtime_id'], port, include_details=True)

                    done = prepare('original-receipt'); left = prepare('unfinished-draft')
                    tracking_lost = level in ('danger', 'partial-loss')
                    done_bytes = fixture_receipt(done, status='succeeded', job_id='7101', exit={'exit_code': 0},
                                                 **({'tracking_schema': 2} if tracking_lost else {}))
                    unfinished = None
                    if level in ('warning', 'partial-loss'):
                        unfinished = prepare('original-attempt')
                        fixture_receipt(unfinished, status='unknown', submit_attempted=True, managed_schedule_parent=True)
                    observed = inventory()
                    self.assertEqual((observed['unfinishedCount'], observed['trackedCount'], observed['lostCount']),
                                     {'ready': (0, 1, 0), 'warning': (1, 2, 0), 'danger': (0, 1, 1), 'partial-loss': (1, 2, 1)}[level])
                    if level == 'warning':
                        # Another desktop recorded an attempt after the user saw the original count.
                        late = prepare('second-desktop'); fixture_receipt(late, status='queued', job_id='7102', managed_schedule_parent=True)
                        rejected = approve(observed)
                        self.assertEqual(rejected.start()[2]['code'], 'service_update_review_changed')
                        self.assertEqual(rejected.read(), ('EXITED', '-', {'reason': 'failed'}))
                        rejected.finish()
                        self.assertEqual(request(old, '/api/health')['runtime_id'], previous['expected_runtime_id'])
                        self.assertEqual(self.owned_workers(root, port), old_workers)
                        observed = inventory()
                        self.assertEqual(observed['unfinishedCount'], 2)
                    if level == 'danger':
                        old.stop()
                        self.stop_workers(root, port)
                        self.assertEqual(inventory()['fingerprint'], observed['fingerprint'])

                    upgraded = approve(observed)
                    health = upgraded.start()
                    self.assertIsInstance(health, dict, health)
                    self.assertEqual((health['root'], health['port'], health['runtime_id']),
                                     (str(root), port, candidate['expected_runtime_id']))
                    self.assertNotEqual(self.owned_workers(root, port), old_workers)
                    self.assertEqual(len(self.owned_workers(root, port)), 1)
                    self.assertEqual((root / 'connection.json').read_bytes(), credentials)
                    self.assertEqual(request(upgraded, '/api/health')['upgrade_inventory_schema'], 1)
                    self.assertEqual(request(upgraded, target)['unfinishedCount'], observed['unfinishedCount'])
                    current = request(upgraded, '/api/cluster/status', {'run_id': done['id']})
                    self.assertEqual((current['job_id'], current['exit']), ('7101', {'exit_code': 0}))
                    restored_input = request(upgraded, '/api/cluster/input', {'run_id': done['id'], 'name': 'run.py'})
                    self.assertEqual(restored_input['sha256'], done['snapshots'][0]['sha256'])
                    self.assertEqual((Path(done['directory']) / 'simulation' / 'run.py').read_text(), 'pass\n')
                    self.assertEqual(request(upgraded, '/api/cluster/observation', {'run_id': left['id']})['status'], 'draft')
                    with closing(sqlite3.connect(root / 'worker.sqlite')) as db:
                        if tracking_lost:
                            self.assertEqual(current['status'], 'tracking_interrupted')
                            self.assertEqual(current['tracking']['lastStatus'], 'succeeded')
                            self.assertEqual(current['tracking']['sourceRuntimeId'], previous['expected_runtime_id'])
                            saved = db.execute('SELECT last_data FROM interrupted_job_tracking WHERE id=?', (done['id'],)).fetchone()[0]
                            with self.assertRaisesRegex(sqlite3.IntegrityError, 'tracking_interrupted'):
                                db.execute("UPDATE objects SET data='{}' WHERE kind='cluster-run' AND id=?", (done['id'],))
                            for path in ('/api/cluster/submit', '/api/cluster/cancel'):
                                self.assertEqual(request(upgraded, path, {'run_id': done['id']})['status'], 'tracking_interrupted')
                        else:
                            saved = db.execute("SELECT data FROM objects WHERE kind='cluster-run' AND id=?", (done['id'],)).fetchone()[0]
                        self.assertEqual(saved, done_bytes)
                    if unfinished:
                        identifier = unfinished['id']
                        current = request(upgraded, '/api/cluster/status', {'run_id': identifier})
                        self.assertEqual(current['status'], 'unknown')
                        self.assertIsNone(current['job_id'])
                        remote = scheduler_root / identifier
                        remote.mkdir()
                        (remote / 'exit.json').write_text(json.dumps({'nonce': unfinished['nonce'], 'job_id': '7103', 'exit_code': 0}))
                        current = request(upgraded, '/api/cluster/status', {'run_id': identifier})
                        self.assertEqual((current['id'], current['status'], current['job_id']), (identifier, 'succeeded', '7103'))
                    new_workers = self.owned_workers(root, port)
                    replay = approve(observed)
                    self.assertEqual(replay.start()['runtime_id'], candidate['expected_runtime_id'])
                    self.assertEqual(self.owned_workers(root, port), new_workers)
                    replay.stop()
                    upgraded.stop()
                finally:
                    for client in clients:
                        client.dispose()
                    self.stop_workers(root, port)

    def test_second_desktop_discovers_original_workspace_and_uses_the_same_live_worker(self):
        import pwd
        from studio_worker.workspace import service_discovery as probe
        with tempfile.TemporaryDirectory(prefix='aimatterlab-two-desktops-') as directory:
            home = Path(directory)
            workspace = home / 'cluster-work'
            for part in ('workfile', 'software'):
                (workspace / part).mkdir(parents=True)
            with socket.socket() as free:
                free.bind(('127.0.0.1', 0))
                port = free.getsockname()[1]
            identity = {'uid':os.getuid(), 'account':pwd.getpwuid(os.getuid()).pw_name, 'hostname':socket.gethostname(),
                        'machineId':Path('/etc/machine-id').read_text().strip()}
            planned = probe.discover(home, str(workspace), identity['account'], identity['hostname'],
                                     identity['machineId'], 'first-desktop', True)
            self.assertEqual(planned['status'], 'new')
            namespace, root = planned['namespace'], Path(planned['root'])
            from studio_worker.workspace.service_authority import workspace_owner, claim_workspace_owner
            claim_workspace_owner(workspace, workspace_owner(namespace, str(root), identity))
            hello, source, packed, _, _ = bundle(port, workspace=workspace, profile_id=namespace)
            first = Client(directory, hello, source, packed)
            second = restarted = None
            try:
                health = first.start()
                self.assertIsInstance(health, dict, health)
                host = health['hostIdentity'] if 'hostIdentity' in health else {key: health[key] for key in ('hostname', 'uid', 'machineId')}
                account = pwd.getpwuid(host['uid']).pw_name
                resource = probe.digest(namespace, host['hostname'], host['uid'], host['machineId'], account)
                workspace_id = probe.digest(resource, str(workspace))
                discover = lambda: probe.discover(home, str(workspace), account, host['hostname'], host['machineId'], 'second-desktop-profile', True)
                self.assertEqual(discover()['root'], str(workspace / '.aimatterlab/job-service'))
                result = first.request('/api/resource-workspace/register', {'resource_id':resource,'workspace_id':workspace_id,
                    'profile_id':namespace, 'root':str(workspace), 'account':account, 'host_identity':host})
                self.assertEqual(result['status'], 200, result)
                observed = discover()
                self.assertEqual(observed, {'status':'existing','namespace':namespace,'root':str(root),'runtimeId':health['runtime_id'],
                                           'port':port,'association':'registered','authorityReserved':True})
                context = first.request('/api/authoring/context', {'workspace_id':'shared-project','name':'Two desktop fixture','structure_paths':[],'selected_paths':[]})
                project = context['data']['project']['id']
                self.assertEqual(first.request('/api/workspace/write', {'project_id':project,'name':'shared.txt','content':'first'})['status'], 200)
                before = self.owned_workers(root, port)
                second = Client(directory, {**hello, 'profile_id':observed['namespace'], 'port':observed['port'],
                    'expected_runtime_id':observed['runtimeId'], 'worker_manifest_sha256': None, 'reuse_only':True, 'cache_only':True}, source, packed)
                self.assertEqual(second.start()['runtime_id'], health['runtime_id'])
                self.assertEqual(second.request('/api/workspace/read', {'project_id':project,'name':'shared.txt'})['data']['text'], 'first')
                self.assertEqual(second.request('/api/workspace/write', {'project_id':project,'name':'shared.txt','content':'second'})['status'], 200)
                self.assertEqual(first.request('/api/workspace/read', {'project_id':project,'name':'shared.txt'})['data']['text'], 'second')
                self.assertEqual(self.owned_workers(root, port), before)
                self.assertFalse(any(kind=='INSTALL_END' for kind,_ in second.uploads))
                self.assertEqual([child for child in root.parent.iterdir() if (child/'worker.sqlite').exists()], [root])
                self.assertEqual(json.loads((root / 'ssh-service.json').read_text()), {
                    'schema_version':2,'profile_id':namespace,'role':'ssh-login-service','runtime_id':health['runtime_id'],'port':port})
                run_id = 'original-completed-run'
                with sqlite3.connect(root / 'worker.sqlite') as db:
                    db.execute('INSERT INTO runs VALUES(?,?,?,?,?)', (run_id, project, 'fixture-intent', 'fixture-hash',
                        json.dumps({'id':run_id,'name':'Original task','project_id':project,'status':'succeeded'})))
                for client in (first, second):
                    runs = client.request('/api/runs')['data']
                    self.assertEqual([(row['id'], row['status']) for row in runs], [(run_id, 'succeeded')])
                second.stop()
                first.stop()
                self.stop_workers(root, port)
                offline = discover()
                self.assertEqual(offline, {'status':'offline','namespace':namespace,'root':str(root),'runtimeId':health['runtime_id'],
                                           'port':port,'registeredEndpoint':True,'authorityReserved':True})
                restarted = Client(directory, {**hello, 'profile_id':offline['namespace'], 'port':offline['port'],
                    'expected_runtime_id':offline['runtimeId'], 'worker_manifest_sha256': None, 'reuse_only':True,
                    'cache_only':True, 'start_cached':True}, source, packed)
                self.assertEqual(restarted.start()['runtime_id'], health['runtime_id'])
                self.assertEqual([(row['id'], row['status']) for row in restarted.request('/api/runs')['data']],
                                 [(run_id, 'succeeded')])
                restarted.stop()
            finally:
                first.dispose()
                if second:
                    second.dispose()
                if restarted:
                    restarted.dispose()
                self.stop_workers(root, port)

    @unittest.skipUnless(os.environ.get('STUDIO_TEST_RELEASED_031_WORKER'), 'Extracted 0.3.1 worker required')
    def test_reviewed_upgrade_fences_released_startup_and_late_requests_on_the_original_root(self):
        from studio_worker.infrastructure.upgrade_inventory import read_upgrade_inventory

        released = Path(os.environ['STUDIO_TEST_RELEASED_031_WORKER'])
        transport = released.parents[1] / 'terminal-service/python'
        with tempfile.TemporaryDirectory(prefix='aimatterlab-reviewed-fence-') as folder:
            with socket.socket() as first_port, socket.socket() as spare_port:
                for listener in (first_port, spare_port):
                    listener.bind(('127.0.0.1', 0))
                port, other_port = (listener.getsockname()[1] for listener in (first_port, spare_port))
            previous, old_source, old_packed, _, _ = bundle(port, released, transport=transport)
            candidate, source, packed, _, _ = bundle(port)
            root = Path(folder) / '.local/state/gpu-sampling-studio/ssh-services' / previous['profile_id']
            runtime = root / 'runtimes' / previous['expected_runtime_id']
            clients = []
            inflight = None

            def client(hello, transport=TRANSPORT):
                bridge_source, bundle_source = (source, packed) if transport == TRANSPORT else (old_source, old_packed)
                value = Client(folder, hello, bridge_source, bundle_source, transport=transport)
                clients.append(value)
                return value

            def project(handle, name):
                return handle.request('/api/projects', {'name':name, 'policy':{'input_roots':[folder]}})

            def old_program(arguments, including_service_root=True):
                environment = {**os.environ, 'HOME':folder, 'PYTHONPATH':str(runtime),'PYTHONDONTWRITEBYTECODE':'1'}
                environment.pop('STUDIO_SSH_SERVICE_ROOT', None)
                if including_service_root:
                    environment['STUDIO_SSH_SERVICE_ROOT'] = str(root)
                return subprocess.run([sys.executable, '-B', *arguments], cwd=runtime, env=environment,
                                      stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=20)

            try:
                old = client(previous, transport)
                self.assertEqual(old.start()['runtime_id'], previous['expected_runtime_id'])
                old_workers = self.owned_workers(root, port)
                self.assertEqual(len(old_workers), 1)
                original = project(old, 'Original project')
                self.assertEqual(original['status'], 200, original)
                credentials = (root / 'connection.json').read_bytes()
                # Hold an accepted HTTP request across controller replacement.
                # A partial body lets the real old handler wait before dispatch.
                legacy_spec = importlib.util.spec_from_file_location('released_peer_proof', runtime / 'ssh_service_bridge.py')
                legacy = importlib.util.module_from_spec(legacy_spec)
                legacy_spec.loader.exec_module(legacy)
                inflight = socket.create_connection(('127.0.0.1', port), timeout=2)
                self.assertTrue(legacy.owns_stream(root, port, inflight))
                pending_body = json.dumps({'name':'In-flight released write','policy':{'input_roots':[folder]}}).encode()
                token = json.loads(credentials)['admin']
                header = ('POST /api/projects HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\n'
                          f'Authorization: Bearer {token}\r\nContent-Length: {len(pending_body)}\r\n\r\n')
                inflight.sendall(header.encode() + pending_body[:1])
                observed = read_upgrade_inventory(root, 1, previous['expected_runtime_id'], port)
                review = {'source_root':str(root),'source_port':port,'source_runtime_id':previous['expected_runtime_id'],
                          'target_runtime_id':candidate['expected_runtime_id'],'fingerprint':observed['fingerprint']}
                upgraded = client({**candidate, 'update_review':review})
                self.assertEqual(upgraded.start()['runtime_id'], candidate['expected_runtime_id'])
                current_workers = self.owned_workers(root, port)
                self.assertEqual(len(current_workers), 1)
                self.assertNotEqual(current_workers, old_workers)
                self.assertEqual((root / 'connection.json').read_bytes(), credentials)
                self.assertTrue(runtime.is_dir())
                source_text = (REPO / 'backend/main/compute/existing-worker.mjs').read_text()
                start_probe = source_text.split('LEGACY_WORKER_START_PROBE=String.raw\x60', 1)[1].split('\x60;', 1)[0]
                for path, expected in ((root, 'same_root_controller'), (Path(folder) / 'local-state', 'available')):
                    output = subprocess.check_output([sys.executable, '-B', '-c', start_probe, str(path), str(other_port)])
                    self.assertEqual(json.loads(output)['status'], expected)
                try:
                    inflight.sendall(pending_body[1:])
                    self.assertEqual(inflight.recv(1024), b'')
                except (BrokenPipeError, ConnectionResetError):
                    pass
                self.assertEqual([row['name'] for row in upgraded.request('/api/projects')['data']], ['Original project'])

                self.assertEqual(project(old, 'Late released write')['status'], 502)
                self.assertEqual(client(previous, transport).start()[2]['code'], 'namespace_unsafe')
                stale = old_program([str(runtime / 'bootstrap.py'), '--root', str(root), '--port', str(port)])
                self.assertNotEqual(stale.returncode, 0)
                self.assertEqual(self.owned_workers(root, port), current_workers)
                self.assertEqual(project(upgraded, 'Current project')['status'], 200)

                upgraded.stop()
                self.stop_workers(root, port)
                cached = client({**previous, 'reuse_only':True, 'start_cached':True}, transport)
                self.assertEqual(cached.start()[2]['code'], 'namespace_unsafe')
                direct = old_program(['-m', 'studio_worker.server', '--root', str(root), '--port', str(other_port)],
                                     including_service_root=False)
                self.assertNotEqual(direct.returncode, 0)
                self.assertIn(b'Worker store schema 3 is newer', direct.stderr)

                resumed = client({**candidate, 'reuse_only':True, 'start_cached':True})
                self.assertEqual(resumed.start()['runtime_id'], candidate['expected_runtime_id'])
                self.assertEqual({row['name'] for row in resumed.request('/api/projects')['data']},
                                 {'Original project', 'Current project'})
                resumed.stop()
            finally:
                if inflight:
                    inflight.close()
                for value in clients:
                    value.dispose()
                self.stop_workers(root, port)
                self.stop_workers(root, other_port)

    @unittest.skipUnless(os.environ.get('STUDIO_TEST_RELEASED_031_WORKER'), 'Extracted 0.3.1 worker required')
    def test_released_workers_can_still_write_the_same_workspace_until_verified_retirement(self):
        import pwd
        from studio_worker.workspace.service_authority import claim_workspace_owner, workspace_owner
        from studio_worker.workspace import service_discovery as probe
        released = Path(os.environ['STUDIO_TEST_RELEASED_031_WORKER'])
        with tempfile.TemporaryDirectory(prefix='aimatterlab-old-workspace-owners-') as directory:
            home = Path(directory)
            work = home/'shared-work'
            for name in ('workfile', 'software'):
                (work/name).mkdir(parents=True)
            leases = []
            try:
                for namespace in ('legacy-a', 'legacy-b'):
                    with socket.socket() as free:
                        free.bind(('127.0.0.1', 0))
                        port = free.getsockname()[1]
                    hello, source, packed, _, _ = bundle(port, released, profile_id=namespace)
                    root = home/'.local/state/gpu-sampling-studio/ssh-services'/namespace
                    client = Client(directory, hello, source, packed)
                    leases.append((client, root, port))
                    ready = client.start()
                    identity = {key:ready[key] for key in ('hostname', 'uid', 'machineId')}
                    account = pwd.getpwuid(identity['uid']).pw_name
                    if namespace == 'legacy-a':
                        owner = workspace_owner(namespace, str(root), {**identity,'account':account})
                        claim_workspace_owner(work, owner)
                    rid = probe.digest(namespace, identity['hostname'], identity['uid'], identity['machineId'], account)
                    wid = probe.digest(rid, str(work))
                    data = {'root':str(work),'profile_id':namespace,'resource_id':rid,'workspace_id':wid,
                            'account':account,'host_identity':identity}
                    reply = client.request('/api/resource-workspace/register', data)
                    self.assertEqual(reply['status'], 200, reply)
                observed = probe.discover(home, str(work), account, identity['hostname'], identity['machineId'], 'new-desktop', True)
                self.assertEqual((observed['status'], observed['reason'], observed['sourceCount']),
                                 ('ambiguous', 'competing_service_bindings', 2))
                for client, original_root, _ in leases:
                    self.assertEqual(client.request('/api/health')['data']['root'], str(original_root))
            finally:
                for client, root, port in leases:
                    client.dispose()
                    self.stop_workers(root, port)

    @unittest.skipUnless(os.environ.get('STUDIO_TEST_RELEASED_031_WORKER'), 'Extracted 0.3.1 worker required')
    def test_approved_workspace_migration_fences_both_old_roots_and_tracks_original_jobs(self):
        import pwd
        from studio_worker.infrastructure.upgrade_inventory import read_upgrade_inventory
        from studio_worker.workspace.service_discovery import digest

        released = Path(os.environ['STUDIO_TEST_RELEASED_031_WORKER'])
        transport = released.parents[1] / 'terminal-service/python'
        libraries = [WORKER/'studio_worker/infrastructure/sqlite_snapshot.py',
            *(WORKER/'studio_worker/workspace'/name for name in ('service_authority.py','service_discovery.py','migration_configuration.py','service_migration.py')),
            TRANSPORT.parent/'workspace-service.py']
        code = '\n'.join(path.read_text() for path in libraries[:-1])
        entrypoint = libraries[-1].read_text()
        initial_worker = WORKER
        shared_id = 'a' * 24

        def port():
            with socket.socket() as listener:
                listener.bind(('127.0.0.1', 0))
                return listener.getsockname()[1]

        def request(connection, target, data=None):
            reply = connection.request(target, data)
            self.assertEqual(reply['status'], 200, reply)
            return reply['data']

        with tempfile.TemporaryDirectory(prefix='aimatterlab-actual-workspace-migration-') as folder:
            home = Path(folder)
            workspace = home/'project'
            for part in ('workfile','software'):
                (workspace/part).mkdir(parents=True)
            parent = home/'.local/state/gpu-sampling-studio/ssh-services'
            sources, clients, expected_configuration = [], [], {}

            def probe(action, fingerprint='', runtime='', *, interrupt=False, change_configuration=False):
                failure = '''
_real_stage = stage_private_authority
def stage_private_authority(path, value):
    if path.parent.name == 'migration-old-b' and value.get('role') == 'retired-workspace-service':
        raise OSError('fixture interruption before the second retirement receipt')
    return _real_stage(path, value)
''' if interrupt else ''
                mutation = '''
_real_plan = migration_plan
def migration_plan(workspace, identity, result):
    plan = _real_plan(workspace, identity, result)
    if plan:
        database = Path(sys.argv[1]) / '.local/state/gpu-sampling-studio/ssh-services/migration-old-b/worker.sqlite'
        with closing(sqlite3.connect(database)) as db, db:
            identifier, raw = db.execute("SELECT id,data FROM objects WHERE kind='project'").fetchone()
            row = json.loads(raw)
            row['policy']['max_seconds'] -= 1
            db.execute("UPDATE objects SET data=? WHERE kind='project' AND id=?", (json.dumps(row),identifier))
    return plan
''' if change_configuration else ''
                output = subprocess.check_output([sys.executable,'-I','-c',code+'\n'+failure+'\n'+mutation+'\n'+entrypoint,folder,str(workspace),account,
                    identity['hostname'],identity['machineId'],'migration-desktop','ok','null','',action,fingerprint,runtime], text=True)
                return json.loads(output)

            try:
                for name in ('migration-old-a','migration-old-b'):
                    listen_port = port()
                    hello, source, packed, _, _ = bundle(listen_port, released, profile_id=name, transport=transport)
                    root = parent/name
                    connection = Client(folder, hello, source, packed, transport=transport)
                    clients.append((connection, root, listen_port))
                    ready = connection.start()
                    self.assertIsInstance(ready, dict, ready)
                    identity = {key:ready[key] for key in ('hostname','uid','machineId')}
                    account = pwd.getpwuid(identity['uid']).pw_name
                    resource = digest(name, identity['hostname'], identity['uid'], identity['machineId'], account)
                    registration = {'resource_id':resource,'workspace_id':digest(resource,str(workspace)),
                        'profile_id':name,'root':str(workspace),'account':account,'host_identity':identity}
                    request(connection, '/api/resource-workspace/register', registration)
                    scheduler_root = workspace/'workfile'/name
                    scheduler_root.mkdir()
                    input_file = scheduler_root/'run.py'
                    input_file.write_text(f'# {name}\n')
                    environment = request(connection, '/api/environments', {'id': name+'-environment',
                        'name':name+' environment','executables':{'python':sys.executable}})
                    queue = name+'-reviewed'
                    target_id = 'approved-'+name
                    target_queue = {'id':target_id,'queue':queue,'usage_class':'owned','enabled':True,
                        'engines':['pydyn.md'],'environment':{'executables':{'python':sys.executable}},
                        'activation':'','limits':{'cpus':1,'gpus':0,'memory_mb':512,'max_seconds':60}}
                    scheduler = request(connection, '/api/ssh-service/scheduler', {'name':name,'scheduler':'slurm',
                        'queue':'fixture','remote_root':str(scheduler_root),'read_roots':[],
                        'limits':{'cpus':1,'gpus':0,'memory_mb':512},'environment':{'executables':{'python':sys.executable}},
                        'queue_targets':[target_queue]})
                    queue_policy = {'profile_version':scheduler['version'],'allowed_target_ids':[target_id],
                        'new_submission_order':[target_id],'paid':{'permitted':False,'conditions_known':False,'conditions':''}}
                    project = request(connection, '/api/projects', {'name':name,'policy':{
                        'clusters':[scheduler['id']],'environments':[environment['id']],'input_roots':[str(scheduler_root)],
                        'cluster_queue_policies':{scheduler['id']:queue_policy}}})
                    spec = {'name':name,'idempotency_key':'one',
                        'project_id':project['id'],'cluster_id':scheduler['id'],'engine':'pydyn.md','inputs':{'run.py':str(input_file)},
                        'parameters':{},'max_seconds':30,'gpu':0,'resources':{'cpus':1,'gpus':0,'memory_mb':512}}
                    expected_configuration[name] = {'environment':environment,'project':project,'scheduler':scheduler,'spec':spec,'queue':queue}
                    run = request(connection, '/api/cluster/prepare', {'spec':spec})
                    folder_run = root/'cluster-runs'/shared_id
                    Path(run['directory']).rename(folder_run)
                    with sqlite3.connect(root/'worker.sqlite') as db:
                        raw = db.execute("SELECT data FROM objects WHERE kind='cluster-run' AND id=?", (run['id'],)).fetchone()[0]
                        stored = json.loads(raw)
                        stored.update(id=shared_id,directory=str(folder_run),job_name='gss-'+shared_id,remote_directory=str(scheduler_root/shared_id))
                        stored.update(status='succeeded',job_id='8122',exit={'exit_code':0}) if name.endswith('-a') else stored.update(status='unknown')
                        db.execute("UPDATE objects SET id=?,data=? WHERE kind='cluster-run' AND id=?", (shared_id,json.dumps(stored),run['id']))
                    remote_job = scheduler_root/shared_id
                    remote_job.mkdir()
                    (remote_job/'console.log').write_text(f'{name} log\n')
                    if name.endswith('-b'):
                        (remote_job/'.submit-attempt').write_text(stored['nonce'])
                    else:
                        (remote_job/'result.txt').write_text('retained result\n')
                        request(connection,'/api/cluster/collect',{'run_id':shared_id,'names':['result.txt']})
                        with sqlite3.connect(root/'worker.sqlite') as db:
                            stored = json.loads(db.execute("SELECT data FROM objects WHERE kind='cluster-run' AND id=?", (shared_id,)).fetchone()[0])
                    sources.append((root,stored,hello,source,packed))

                preview = probe('preview')
                self.assertEqual((preview['reason'], preview['sourceCount']), ('competing_service_bindings', 2))
                self.assertNotIn('migrationReview', preview)
                unreadable = parent/'unchecked-third'
                unreadable.mkdir()
                self.assertEqual(probe('preview')['reason'], 'competing_service_bindings')
                self.assertIn('migrationReview', probe('migration-review'))
                unreadable.rmdir()

                shared_root = home/'other-workspace'
                for part in ('workfile','software'):
                    (shared_root/part).mkdir(parents=True)
                shared = {**registration,'workspace_id':digest(resource,str(shared_root)),'root':str(shared_root)}
                request(connection, '/api/resource-workspace/register', shared)
                self.assertNotIn('migrationReview', probe('migration-review'))
                self.assertEqual(request(connection, '/api/resource-workspace/allocate', {'resource_id':resource,
                    'workspace_id':shared['workspace_id'],'provider':'codex','thread_id':'other-owner','date':'2026-12-04'})['root'],str(shared_root))
                with sqlite3.connect(root/'worker.sqlite') as db:
                    db.execute("DELETE FROM objects WHERE kind='resource-workspace' AND id=?", (shared['workspace_id'],))
                    db.execute("DELETE FROM objects WHERE kind='resource-workspace-session' AND json_extract(data,'$.workspace_id')=?", (shared['workspace_id'],))

                review = probe('migration-review')['migrationReview']
                self.assertEqual((review['level'],review['unfinishedCount'],review['totalCount'],review['lossCount']), ('warning',1,2,0))
                candidate_runtime = bundle(worker=initial_worker)[0]['expected_runtime_id']
                self.assertTrue(probe('migrate','0'*64,candidate_runtime)['claimChanged'])
                self.assertTrue(all(self.owned_workers(path, listen) for _, path, listen in clients))

                controller_pids = {path:self.owned_workers(path,listen) for _, path, listen in clients}
                shared_project_id = 'same-project-different-authorization'
                for index, (client, _, _) in enumerate(clients):
                    request(client, '/api/projects', {'id':shared_project_id,'name':'Review fixture','policy':{
                        'input_roots':[str(workspace/'workfile')],'max_seconds':60+index}})
                config_conflict = probe('migration-review')
                self.assertEqual(config_conflict.get('migrationBlockedReason'), 'workspace_migration_project_conflict', config_conflict)
                self.assertNotIn('migrationReview',config_conflict)
                self.assertTrue(probe('migrate',review['fingerprint'],candidate_runtime)['claimChanged'])
                self.assertFalse((workspace/'.aimatterlab-workspace-migration.json').exists())
                for client, path, listen in clients:
                    self.assertEqual(self.owned_workers(path,listen), controller_pids[path])
                    self.assertEqual(request(client,'/api/health')['root'],str(path))
                    with sqlite3.connect(path/'worker.sqlite') as db:
                        db.execute("DELETE FROM objects WHERE kind='project' AND id=?", (shared_project_id,))

                review = probe('migration-review')['migrationReview']
                changed = probe('migrate',review['fingerprint'],candidate_runtime,change_configuration=True)
                self.assertTrue(changed.get('claimChanged'), changed)
                self.assertFalse((workspace/'.aimatterlab-workspace-migration.json').exists())
                for client, path, listen in clients:
                    self.assertEqual(self.owned_workers(path,listen), controller_pids[path])
                    current_projects = request(client,'/api/projects')
                    self.assertEqual(len(current_projects),1)
                    expected_configuration[path.name]['project'] = current_projects[0]
                revision = probe('migration-review')['migrationReview']
                self.assertNotEqual(revision['fingerprint'],review['fingerprint'])
                review = revision

                first_root, first_row, *_ = sources[0]
                with sqlite3.connect(first_root/'worker.sqlite') as db:
                    db.execute("UPDATE objects SET data=? WHERE kind='cluster-run' AND id=?", (json.dumps({**first_row,'tracking_schema':2}),shared_id))
                self.assertTrue(probe('migrate',review['fingerprint'],candidate_runtime)['claimChanged'])
                red = probe('migration-review')['migrationReview']
                self.assertEqual((red['level'],red['unfinishedCount'],red['lossCount']), ('danger',1,1))

                interrupted = probe('migrate',red['fingerprint'],candidate_runtime,interrupt=True)
                self.assertNotIn('migrationTransferred', interrupted)
                self.assertFalse(Path(red['targetRoot']).exists())
                self.assertEqual(probe('preview')['reason'], 'competing_service_bindings')
                self.assertEqual(probe('migration-review')['migrationReview']['fingerprint'], red['fingerprint'])

                # Another service on the same host serves a different workspace throughout the transfer.
                other_port = port()
                other_name = 'independent-workspace-service'
                other_hello, other_source, other_worker, _, _ = bundle(other_port,released,profile_id=other_name,transport=transport)
                other_root = parent/other_name
                independent = Client(folder,other_hello,other_source,other_worker,transport=transport)
                clients.append((independent,other_root,other_port))
                self.assertEqual(independent.start()['runtime_id'],other_hello['expected_runtime_id'])
                other_resource = digest(other_name,identity['hostname'],identity['uid'],identity['machineId'],account)
                other_registration = {**shared,'profile_id':other_name,'resource_id':other_resource,
                    'workspace_id':digest(other_resource,str(shared_root))}
                request(independent,'/api/resource-workspace/register',other_registration)
                unaffected_cache = cache_evidence(other_root)
                other_input = shared_root/'workfile'/'input.txt'
                other_input.write_text('other workspace input\n')
                receipt = probe('migrate',red['fingerprint'],candidate_runtime)
                self.assertTrue(receipt.get('migrationTransferred'), receipt)
                retired = [str(path) for path, *_ in sources]
                self.assertEqual(receipt['retiredSourceRoots'], retired)
                self.assertEqual(probe('migrate',red['fingerprint'],candidate_runtime), receipt)
                target_root = Path(red['targetRoot'])
                self.assertEqual(target_root,workspace/'.aimatterlab/job-service')
                target_marker = json.loads((target_root/'ssh-service.json').read_text())
                for path, _, old_hello, old_source, old_worker in sources:
                    self.assertFalse(self.owned_workers(path,old_hello['port']))
                    stale = Client(folder, {**old_hello, 'reuse_only':True,'start_cached':True}, old_source, old_worker, transport=transport)
                    clients.append((stale,path,old_hello['port']))
                    self.assertEqual(stale.start()[2]['code'], 'namespace_unsafe')
                    with sqlite3.connect(path/'worker.sqlite') as db:
                        with self.assertRaisesRegex(sqlite3.OperationalError, 'studio_workspace_migration_owner'):
                            db.execute("UPDATE objects SET data='{}' WHERE kind='cluster-run' AND id=?", (shared_id,))

                # A previously retired 0.3.2/0.3.3 source may already have archived its programs.
                (first_root/'runtimes').rename(first_root/'.retired-runtimes')
                operator_note = first_root/'.retired-runtimes/operator-note.txt'
                operator_note.write_text('keep this file\n')
                target_hello, target_source, target_worker, _, _ = bundle(target_marker['port'],initial_worker,profile_id=receipt['namespace'],workspace=workspace)
                target = Client(folder,target_hello,target_source,target_worker)
                clients.append((target,target_root,target_marker['port']))
                self.assertEqual(target.start()['runtime_id'], candidate_runtime)
                restored_projects = {row['id']:row for row in request(target,'/api/projects')}
                restored_environments = {row['id']:row for row in request(target,'/api/environments')}
                restored_clusters = {row['id']:row for row in request(target,'/api/clusters')}
                for original in expected_configuration.values():
                    project = original['project']
                    environment = original['environment']
                    profile_id = original['scheduler']['id']
                    self.assertEqual(restored_projects[project['id']]['policy'],project['policy'])
                    self.assertEqual(restored_projects[project['id']]['revision'],project['revision'])
                    self.assertEqual(restored_environments[environment['id']],environment)
                    scheduler = request(target,'/api/cluster/profile',{'cluster_id':profile_id})
                    self.assertEqual(scheduler['service_binding'],{'root':str(target_root),**identity})
                    self.assertEqual(scheduler['version'],original['scheduler']['version'])
                    self.assertEqual(scheduler['queue_targets'],original['scheduler']['queue_targets'])
                    self.assertEqual(restored_clusters[profile_id]['queue_targets'],scheduler['queue_targets'])
                    skill = request(target,'/api/cluster/skill',{'project_id':project['id'],'cluster_id':profile_id})
                    self.assertEqual(skill['version'],scheduler['version'])
                    self.assertIn(original['queue'],skill['source'])
                adopted = request(target, '/api/cluster-runs')
                self.assertEqual(len(adopted),2)
                self.assertEqual(len({job['id'] for job in adopted}),2)
                self.assertEqual({job['migration_origin']['run_id'] for job in adopted},{shared_id})
                by_root = {job['migration_origin']['root']:job for job in adopted}
                lookup = '/api/maintenance/migrated-run'
                original_run = {'kind':'cluster-run','run_id':shared_id,**identity}
                for old_root, job in by_root.items():
                    observed = request(target, lookup, {**original_run,'root':old_root})
                    self.assertEqual((observed['id'],observed['migration_origin']), (job['id'],job['migration_origin']))
                for mismatched in ({'root':str(target_root)},{'machineId':'other-machine'},{'kind':'run'}):
                    reply = target.request(lookup, {**original_run,'root':str(first_root),**mismatched})
                    self.assertEqual(reply['status'], 400, reply)
                for path, _, *_ in sources:
                    job = by_root[str(path)]
                    contents = request(target,'/api/cluster/input',{'run_id':job['id'],'name':'run.py'})
                    self.assertEqual(contents['text'], f'# {path.name}\n')
                self.assertEqual(by_root[str(first_root)]['tracking']['lastStatus'],'succeeded')
                own = expected_configuration['migration-old-a']
                unrelated = expected_configuration['migration-old-b']
                cross_project = target.request('/api/cluster/prepare', {'spec':{**own['spec'],
                    'cluster_id':unrelated['scheduler']['id'],'idempotency_key':'cross-project'}})
                self.assertEqual(cross_project['status'],403,cross_project)
                wrong_queue = target.request('/api/cluster/prepare', {'spec':{**own['spec'],'idempotency_key':'bad-queue',
                    'resources':{**own['spec']['resources'],'queue_target_id':'unapproved'}}})
                self.assertEqual(wrong_queue['status'],403,wrong_queue)
                prepared = request(target,'/api/cluster/prepare',{'spec':{**own['spec'],'idempotency_key':'after-migration'}})
                self.assertEqual(prepared['resources']['queue'],own['queue'])
                second_root, second_row, *_ = sources[1]
                ongoing = by_root[str(second_root)]
                self.assertEqual((ongoing['status'],ongoing['job_id']), ('unknown',None))
                self.assertTrue((second_root/'runtimes'/sources[1][2]['expected_runtime_id']).is_dir())
                target_port = target_marker['port']
                inventory_path = '/api/maintenance/upgrade-inventory'

                def alternate(name):
                    package = home/name
                    for filename in worker_files(WORKER):
                        destination = package/filename
                        destination.parent.mkdir(parents=True,exist_ok=True)
                        destination.write_bytes((WORKER/filename).read_bytes())
                    with (package/'pyproject.toml').open('a') as metadata:
                        metadata.write(f'\n# Fixture build {name}\n')
                    return bundle(target_port, package, profile_id=receipt['namespace'], workspace=workspace)

                def upgrade(bundle_version, previous_id, inventory):
                    hello, source, packed, _, _ = bundle_version
                    approval = {'source_root':str(target_root),'source_port':target_port,'source_runtime_id':previous_id,
                                'target_runtime_id':hello['expected_runtime_id'],'fingerprint':inventory['fingerprint']}
                    connection = Client(folder,{**hello,'update_review':approval},source,packed)
                    clients.append((connection,target_root,target_port))
                    return connection

                warning = request(target, inventory_path)
                self.assertEqual((warning['unfinishedCount'],warning['trackedCount'],warning['lostCount']), (1,1,0))
                self.assertEqual([row['id'] for row in warning['taskRows']], [ongoing['id']])
                self.assertEqual(read_upgrade_inventory(target_root,1,candidate_runtime,target_port,
                    offline_probe=True)['fingerprint'],warning['fingerprint'])
                yellow_build = alternate('yellow-build')
                replacement = upgrade(yellow_build,candidate_runtime,warning)
                yellow_runtime = replacement.start()['runtime_id']
                self.assertEqual(yellow_runtime, yellow_build[0]['expected_runtime_id'])
                self.assertEqual(request(replacement, '/api/cluster/observation', {'run_id':ongoing['id']})['status'], 'unknown')
                with sqlite3.connect((second_root/'worker.sqlite').as_uri()+'?mode=ro',uri=True) as db:
                    self.assertEqual(db.execute("SELECT count(*) FROM objects WHERE kind='resource-workspace'").fetchone()[0],1)
                self.assertTrue((second_root/'runtimes'/sources[1][2]['expected_runtime_id']).is_dir())

                # 0.3.1 precedes the controller receipt. A later, mismatching controller
                # must be left alone; retry is safe once the original endpoint is verified.
                controller = second_root/'service-controller.json'
                old_hello = sources[1][2]
                checked_controller = {'schema':1,'runtime_id':old_hello['expected_runtime_id'],'port':old_hello['port']}
                different_controller = {**checked_controller,'runtime_id':'0'*20}
                controller.write_text(json.dumps(different_controller))
                controller.chmod(0o600)
                exit_record = Path(second_row['remote_directory'])/'exit.json'
                exit_record.write_text(json.dumps({'nonce':second_row['nonce'],'job_id':'8123','exit_code':0}))
                result = request(replacement,'/api/cluster/status',{'run_id':ongoing['id']})
                self.assertEqual((result['id'],result['status'],result['job_id']), (ongoing['id'],'succeeded','8123'))
                self.assertEqual(json.loads(controller.read_text()),different_controller)
                self.assertTrue((second_root/'runtimes'/old_hello['expected_runtime_id']).is_dir())
                controller.write_text(json.dumps(checked_controller))
                self.assertEqual(request(replacement,'/api/cluster/status',{'run_id':ongoing['id']})['job_id'],'8123')
                self.assertFalse(os.path.lexists(controller))
                self.assertFalse((second_root/'runtimes').exists())
                self.assertFalse((second_root/'.retired-runtimes').exists())
                green = request(replacement, inventory_path)
                self.assertEqual((green['unfinishedCount'],green['trackedCount'],green['lostCount']), (0,1,0))
                green_build = alternate('green-build')
                stale_ready = upgrade(green_build,yellow_runtime,warning)
                self.assertEqual(stale_ready.start()[2]['code'], 'service_update_review_changed')
                replacement.stop()
                self.stop_workers(target_root,target_port)
                green_offline = read_upgrade_inventory(target_root,1,yellow_runtime,target_port,offline_probe=True)
                self.assertEqual(green_offline['fingerprint'],green['fingerprint'])
                refreshed = upgrade(green_build,yellow_runtime,green_offline)
                self.assertEqual(refreshed.start()['runtime_id'],green_build[0]['expected_runtime_id'])
                self.assertEqual(request(refreshed,'/api/cluster/observation',{'run_id':ongoing['id']})['job_id'],'8123')
                self.assertEqual(probe('preview')['retiredSourceRoots'],retired)
                for original_root, _, old_hello, old_source, old_worker in sources:
                    archive = original_root/'.retired-runtimes'
                    if original_root == first_root:
                        self.assertEqual(list(archive.iterdir()),[operator_note])
                        self.assertEqual(operator_note.read_text(),'keep this file\n')
                    else:
                        self.assertFalse(os.path.lexists(archive))
                    retired_marker = json.loads((original_root/'ssh-service.json').read_bytes())
                    self.assertEqual(retired_marker['role'],'retired-workspace-service')
                    self.assertEqual(retired_marker['workspace'],str(workspace))
                    self.assertEqual(retired_marker['target_root'],str(target_root))
                    self.assertNotIn('port',retired_marker)
                    self.assertNotIn('runtime_id',retired_marker)
                    original_identity = json.loads((original_root/'.retired-ssh-service.json').read_bytes())
                    self.assertEqual(original_identity,{'schema_version':1,'role':'ssh-login-service','profile_id':original_root.name})
                    for name in ('service-controller.json','connection.json','runtimes'):
                        self.assertFalse(os.path.lexists(original_root/name), (original_root.name,name))
                    with sqlite3.connect((original_root/'worker.sqlite').as_uri()+'?mode=ro',uri=True) as db:
                        self.assertEqual(db.execute("SELECT count(*) FROM objects WHERE kind='resource-workspace'").fetchone()[0],0)
                    stale = Client(folder,{**old_hello,'reuse_only':True,'start_cached':True},old_source,old_worker,transport=transport)
                    clients.append((stale,original_root,old_hello['port']))
                    self.assertEqual(stale.start()[2]['code'],'namespace_unsafe')
                    job = by_root[str(original_root)]
                    self.assertEqual(request(refreshed,'/api/cluster/input',{'run_id':job['id'],'name':'run.py'})['text'],
                                     f'# {original_root.name}\n')
                    self.assertEqual(request(refreshed,'/api/cluster/log',{'run_id':job['id'],'name':'console.log'})['text'],
                                     f'{original_root.name} log\n')
                result_scope = {'run_id':by_root[str(first_root)]['id'],'project_id':own['project']['id'],'cluster_id':own['scheduler']['id']}
                self.assertEqual(request(refreshed,'/api/cluster/result',{**result_scope,'name':'result.txt'})['text'],'retained result\n')
                self.assertEqual(request(refreshed,'/api/cluster/result',{**result_scope,'list':True})['files'][0]['name'],'result.txt')
                self.assertEqual(cache_evidence(other_root),unaffected_cache)
                self.assertEqual(request(independent,'/api/health')['root'],str(other_root))
                self.assertEqual(other_input.read_text(),'other workspace input\n')
                self.assertEqual(request(independent,'/api/resource-workspace/allocate',{'resource_id':other_resource,
                    'workspace_id':other_registration['workspace_id'],'provider':'codex','thread_id':'independent','date':'2026-12-05'})['root'],str(shared_root))
                if os.environ.get('STUDIO_TEST_RELEASED_032_WORKER'):
                    older_worker = Path(os.environ['STUDIO_TEST_RELEASED_032_WORKER'])
                    legacy_sources = (older_worker/'studio_worker/infrastructure/sqlite_snapshot.py',
                        older_worker/'studio_worker/workspace/service_authority.py',older_worker/'studio_worker/workspace/service_discovery.py',
                        older_worker.parents[1]/'terminal-service/workspace-service.py')
                    legacy_probe = '\n'.join(f.read_text() for f in legacy_sources)
                    def released_preview(checked_workspace, expected=None):
                        raw = subprocess.check_output([sys.executable,'-I','-c',legacy_probe,
                            folder,str(checked_workspace),account,identity['hostname'],identity['machineId'],'other-desktop',
                            'ok',json.dumps(expected)],text=True)
                        return json.loads(raw)

                    # A 0.3.2 desktop can reuse its saved B registration. Its global first-use
                    # scan cannot interpret newer retirement receipts from an unrelated workspace.
                    expected = {'namespace':other_root.name, 'root':str(other_root), 'identity':{**identity,'account':account},
                                'runtimeId':other_hello['expected_runtime_id'], 'port':other_hello['port']}
                    old_bound = released_preview(shared_root,expected)
                    self.assertEqual((old_bound['status'],old_bound['root']),('existing',str(other_root)),old_bound)
                    self.assertEqual(released_preview(shared_root)['reason'],'receipt_unverified')
                    self.assertNotIn(released_preview(workspace)['status'],('new','existing'))
            finally:
                for connection, path, listen_port in clients:
                    connection.dispose()
                    self.stop_workers(path,listen_port)

    def test_fixed_scheduler_inspection_uses_actual_programs_and_authenticated_bridge_without_registration(self):
        with tempfile.TemporaryDirectory(prefix='studio-v2-probe-owned-') as home:
            folder = Path(home) / 'bin'; folder.mkdir()
            scripts = {
                'sinfo': "assert sys.argv[1:] == ['-h','-o','%P|%a|%D|%t|%G']; print('gpu*|up|2|idle|gpu:a100:4')",
                'bqueues': "assert sys.argv[1:] == ['-w']; print('QUEUE_NAME PRIO STATUS MAX JL/U JL/P JL/H NJOBS PEND RUN SUSP'); print('batch 30 Open:Active - - - - 0 0 0 0')",
            }
            for name, code in scripts.items():
                file = folder / name; file.write_text('#!' + sys.executable + '\nimport sys\n' + code + '\n'); file.chmod(0o700)
            with socket.socket() as probe:
                probe.bind(('127.0.0.1', 0)); port = probe.getsockname()[1]
            hello, source, packed, _, _ = bundle(port)
            root = Path(home) / '.local/state/gpu-sampling-studio/ssh-services' / hello['profile_id']
            client = Client(home, hello, source, packed, prefix='import os\nos.environ["PATH"] = %r\n' % str(folder))
            try:
                ready = client.start()
                self.assertEqual(ready['bridge_capabilities'], ['scheduler-inspection-v1'])
                before = cache_evidence(root)
                result = client.request(bridge.SCHEDULER_INSPECTION, {})
                self.assertEqual(result['status'], 200)
                observed = result['data']; self.assertEqual(observed['status'], 'observed')
                self.assertEqual(observed['observations'][0]['queues'], [{'name': 'gpu', 'default': True, 'availability': 'up', 'node_count': 2, 'node_state': 'idle', 'gres': 'gpu:a100:4'}])
                self.assertEqual(observed['observations'][1]['queues'], [{'name': 'batch', 'availability': 'open:active'}])
                self.assertFalse(observed['automatic_retry'])
                self.assertEqual(cache_evidence(root), before)
                for name in ('list_clusters', 'list_projects', 'list_workflows'):
                    reply = client.request('/mcp', {'jsonrpc': '2.0', 'id': name, 'method': 'tools/call', 'params': {'name': name, 'arguments': {}}}, True)
                    self.assertEqual(json.loads(reply['data']['result']['content'][0]['text']), [])
                for data, mcp in [({'command': 'never'}, False), ({}, True), ({}, 0)]:
                    self.assertEqual(client.request(bridge.SCHEDULER_INSPECTION, data, mcp)['status'], 502)
                self.assertEqual(client.request('/api/health')['status'], 200)
                client.stop()
            finally:
                client.dispose(); self.stop_workers(root, port)

    def test_fixed_scheduler_output_and_timeout_are_bounded_with_no_partial_queue_claims(self):
        with tempfile.TemporaryDirectory(prefix='studio-probe-bounds-') as folder:
            executable = Path(folder) / 'sinfo'
            for code, expected in [("print('x'*70000)", 'output_limit'), ("print('not|a|valid|row')", 'invalid_output'), ("import time; time.sleep(30)", 'timed_out')]:
                executable.write_text('#!' + sys.executable + '\n' + code + '\n'); executable.chmod(0o700)
                with patch.dict(os.environ, {'PATH': folder}):
                    started = time.monotonic(); result = bridge.inspect_scheduler()
                self.assertLess(time.monotonic() - started, 6)
                self.assertEqual(result['status'], 'blocked')
                self.assertEqual(result['observations'][0]['status'], expected)
                self.assertEqual(result['observations'][0]['queues'], [])
                self.assertEqual(result['observations'][1]['status'], 'not_found')

    def test_compact_bundle_preserves_pinned_files_and_rejects_malformed_file_offsets(self):
        hello, _, _, value, files = bundle()
        header = json.dumps({**value, 'files': [{k: v for k, v in row.items() if k != 'base64'} for row in value['files']]}, separators=(',', ':')).encode()
        raw = len(header).to_bytes(4, 'big') + header + b''.join(files[row['path']] for row in value['files'])
        restored = bridge.unpack_files(raw)
        self.assertEqual(bridge.validate_manifest(restored, hello), files)
        for broken in (raw[:-1], raw + b'junk', b'\xff\xff\xff\xff' + raw[4:]):
            with self.assertRaises(bridge.Failure):
                bridge.unpack_files(broken)

    def test_negotiated_compact_bundle_compressed_large_reply_and_large_request_keep_stop_barrier(self):
        with tempfile.TemporaryDirectory(prefix='studio-v2-owned-') as home:
            with socket.socket() as probe:
                probe.bind(('127.0.0.1', 0)); port = probe.getsockname()[1]
            hello, source, old_packed, value, files = bundle(port)
            header = json.dumps({**value, 'files': [{k: v for k, v in row.items() if k != 'base64'} for row in value['files']]}, separators=(',', ':')).encode()
            raw = len(header).to_bytes(4, 'big') + header + b''.join(files[row['path']] for row in value['files'])
            packed = gzip.compress(raw, compresslevel=6, mtime=0)
            self.assertLess(len(packed), len(old_packed) * .8)
            hello.update(worker_encoding='gzip-files-v1', response_encoding='gzip-fragments-v1', upload_chunk_bytes=2048,
                         worker_size=len(raw), worker_sha256=hashlib.sha256(raw).hexdigest(), worker_gzip_size=len(packed), worker_gzip_sha256=hashlib.sha256(packed).hexdigest())
            root = Path(home) / '.local/state/gpu-sampling-studio/ssh-services' / hello['profile_id']
            client = Client(home, hello, source, packed)
            try:
                health = client.start(); self.assertEqual(health['runtime_id'], hello['expected_runtime_id'])
                context = client.request('/api/authoring/context', {'workspace_id': 'owned-compressed-fixture', 'name': 'Owned compressed transport', 'structure_paths': [], 'selected_paths': []})
                project = context['data']['project']['id']; content = 'owned harmless transport data\n' * 3000
                self.assertEqual(client.request('/api/workspace/write', {'project_id': project, 'name': 'large-fixture.txt', 'content': content})['status'], 200)
                self.assertEqual(client.request('/api/workspace/read', {'project_id': project, 'name': 'large-fixture.txt'})['data']['text'], content)
                self.assertTrue(any(decode(line)[0] == 'COMPRESSED_BEGIN' for line in client.wire))
                client.stop(); self.assertTrue(self.owned_workers(root, port))
            finally:
                client.dispose(); self.stop_workers(root, port)

    def test_current_worker_manifest_matches_independently_hashed_exact_source_files(self):
        names=worker_files(WORKER)
        self.assertGreaterEqual(len(names),5);self.assertLessEqual(len(names),256)
        files={name:(WORKER/name).read_bytes() for name in names}
        self.assertEqual(runtime_identity(WORKER,names),bridge.digest_files(files)[:20])
        changed=dict(files);first=next(iter(changed));changed[first]+=b'\n# synthetic mutation\n'
        self.assertNotEqual(bridge.digest_files(changed),bridge.digest_files(files))

    def test_actual_cold_then_cached_transport_worker_and_http_keep_remote_credentials(self):
        with tempfile.TemporaryDirectory(prefix='studio-v2-owned-') as home:
            for name in ('hashlib.py', 'json.py', 'sqlite3.py'):
                (Path(home) / name).write_text('raise RuntimeError("UNTRUSTED_CWD_MUST_NOT_EXECUTE")')
            with socket.socket() as probe:
                probe.bind(('127.0.0.1', 0)); port = probe.getsockname()[1]
            hello, source, packed, _, _ = bundle(port)
            clients = []
            root = Path(home) / '.local/state/gpu-sampling-studio/ssh-services' / hello['profile_id']
            try:
                cold = Client(home, hello, source, packed); clients.append(cold); health = cold.start()
                self.assertEqual(health['runtime_id'], hello['expected_runtime_id']); self.assertEqual(health['root'], str(root))
                self.assertEqual([kind for kind, _ in cold.uploads], ['TRANSPORT_END', 'INSTALL_END'])
                self.assertLess(len(packed), hello['worker_size'] // 2)
                self.assertEqual(cold.request('/api/health')['data']['hostIdentity']['uid'], os.getuid())
                self.assertEqual(cold.request('/api/runs/prepare', {})['status'], 403)
                self.assertEqual(cold.request('/mcp', {'jsonrpc': '2.0', 'id': 1, 'method': 'initialize'}, True)['status'], 200)
                tokens = json.loads((root / 'connection.json').read_text())
                cold.stop(); self.assertTrue(self.owned_workers(root, port))
                warm = Client(home, hello, source, packed); clients.append(warm); self.assertEqual({k: v for k, v in warm.start().items() if k != "locations"}, {k: v for k, v in health.items() if k != "locations"})
                self.assertEqual(warm.uploads, [])
                self.assertIn(('HELPER_READY', {'cached': True}), warm.receipts)
                self.assertIn(('WORKER_READY', {'cached': True}), warm.receipts)
                warm.stop(); self.assertTrue(self.owned_workers(root, port))
                records = [decode(line) for line in cold.wire + warm.wire]
                wire = json.dumps(records).encode() + b''.join(base64.b64decode(value['chunk']) for kind, _, value in records if kind == 'FRAGMENT')
                for key in ('admin', 'mcp'):
                    self.assertNotIn(tokens[key].encode(), wire)
                # Removing only the owned transport cache cannot change the
                # original worker fingerprint or force its source upload.
                helper = Path(home) / '.local/state/gpu-sampling-studio/ssh-transport-v2' / hello['transport_sha256'] / 'bridge.py'
                helper.unlink()
                fresh = Client(home, hello, source, packed); clients.append(fresh); self.assertEqual({k: v for k, v in fresh.start().items() if k != "locations"}, {k: v for k, v in health.items() if k != "locations"})
                self.assertEqual([kind for kind, _ in fresh.uploads], ['TRANSPORT_END']); fresh.stop()
                self.assertEqual(len(self.owned_workers(root, port)), 1)
            finally:
                for client in clients: client.dispose()
                self.stop_workers(root, port)

    def test_reuse_only_attaches_same_worker_without_upload_stage_or_bootstrap_and_stop_restores_tty(self):
        with tempfile.TemporaryDirectory(prefix='studio-v2-reuse-owned-') as home:
            with socket.socket() as probe:
                probe.bind(('127.0.0.1', 0)); port = probe.getsockname()[1]
            hello, source, packed, _, _ = bundle(port)
            root = Path(home) / '.local/state/gpu-sampling-studio/ssh-services' / hello['profile_id']
            clients = []
            try:
                setup = Client(home, hello, source, packed); clients.append(setup)
                health = setup.start(); setup.stop()
                before_workers = self.owned_workers(root, port)
                self.assertEqual(len(before_workers), 1)
                before_cache = cache_evidence(root)
                daily_hello = {**hello, 'reuse_only': True}
                guard = Path(home) / 'daily-guard.txt'
                daily = Client(home, daily_hello, source, packed, reuse_guard(guard)); clients.append(daily)
                self.assertEqual({k: v for k, v in daily.start().items() if k != "locations"}, {k: v for k, v in health.items() if k != "locations"})
                self.assertEqual(daily.uploads, [])
                self.assertIn(('WORKER_READY', {'cached': True}), daily.receipts)
                self.assertEqual(daily.request('/api/health')['status'], 200)
                self.assertEqual(daily.request('/mcp', {'jsonrpc': '2.0', 'id': 1, 'method': 'initialize'}, True)['status'], 200)
                self.assertEqual(self.owned_workers(root, port), before_workers)
                daily.stop()
                self.assertEqual(guard.read_text(), 'active\n')
                self.assertEqual(cache_evidence(root), before_cache)
                self.assert_tty_reuse_stop(home, daily_hello)
                self.assertEqual(self.owned_workers(root, port), before_workers)
                self.assertEqual(cache_evidence(root), before_cache)
                # A different pinned runtime is a maintenance request, never an
                # implicit upgrade of the installed and still-running worker.
                upgrade = Client(home, {**daily_hello, 'expected_runtime_id': '0' * 20,
                                 'worker_manifest_sha256': '0' * 64}, source, packed, reuse_guard(guard))
                clients.append(upgrade)
                error = upgrade.start(); self.assertEqual(error[2]['code'], 'maintenance_required')
                self.assertEqual(error[2]['phase'], 'checking_cache')
                self.assertEqual(upgrade.read(), ('EXITED', '-', {'reason': 'failed'})); upgrade.finish()
                self.assertEqual(upgrade.uploads, [])
                self.assertFalse((root / 'runtimes' / ('0' * 20)).exists())
                self.assertEqual(guard.read_text(), 'active\n')
                self.assertEqual(self.owned_workers(root, port), before_workers)
                self.assertEqual(cache_evidence(root), before_cache)
            finally:
                for client in clients: client.dispose()
                self.stop_workers(root, port)

    def test_legacy_cache_only_measures_full_manifest_without_upload_or_source_reconstruction(self):
        with tempfile.TemporaryDirectory(prefix='studio-v2-legacy-cache-') as home:
            with socket.socket() as probe:
                probe.bind(('127.0.0.1', 0)); port = probe.getsockname()[1]
            hello, source, packed, _, _ = bundle(port)
            root = Path(home) / '.local/state/gpu-sampling-studio/ssh-services' / hello['profile_id']
            clients=[]
            try:
                setup=Client(home, hello, source, packed); clients.append(setup); original=setup.start(); setup.stop()
                before=cache_evidence(root); workers=self.owned_workers(root,port)
                cache_only={**hello,'reuse_only':True,'cache_only':True,'worker_manifest_sha256':None}
                daily=Client(home,cache_only,source,b'no original worker source is available'); clients.append(daily)
                observed=daily.start(); self.assertEqual(observed['runtime_manifest_sha256'],hello['worker_manifest_sha256']); self.assertEqual(observed['runtime_source_scope'],'observed-legacy-cache'); self.assertEqual(daily.uploads,[]); self.assertEqual(self.owned_workers(root,port),workers);daily.stop(); self.assertEqual(cache_evidence(root),before)
                pinned=Client(home,{**cache_only,'worker_manifest_sha256':observed['runtime_manifest_sha256']},source,b'no source');clients.append(pinned);self.assertEqual(pinned.start()['runtime_source_scope'],'verified-cached-manifest');self.assertEqual(pinned.uploads,[]);pinned.stop()
            finally:
                for client in clients:client.dispose()
                self.stop_workers(root,port)

    def test_reuse_only_cold_cache_requires_maintenance_without_uploading_or_starting_worker(self):
        with tempfile.TemporaryDirectory(prefix='studio-v2-reuse-cold-owned-') as home:
            with socket.socket() as probe:
                probe.bind(('127.0.0.1', 0)); port = probe.getsockname()[1]
            hello, source, packed, _, _ = bundle(port); hello['reuse_only'] = True
            root = Path(home) / '.local/state/gpu-sampling-studio/ssh-services' / hello['profile_id']
            guard = Path(home) / 'daily-guard.txt'
            client = Client(home, hello, source, packed, reuse_guard(guard))
            try:
                error = client.start(); self.assertEqual(error[2]['code'], 'maintenance_required')
                self.assertEqual(error[2]['phase'], 'checking_cache')
                self.assertEqual(client.read(), ('EXITED', '-', {'reason': 'failed'})); client.finish()
                self.assertEqual([kind for kind, _ in client.uploads], ['TRANSPORT_END'])
                self.assertFalse(any(kind == 'WORKER_NEEDED' for kind, _ in client.receipts))
                self.assertFalse(root.exists()); self.assertEqual(self.owned_workers(root, port), [])
                self.assertEqual(guard.read_text(), 'active\n')
            finally:
                client.dispose(); self.stop_workers(root, port)

    def test_reuse_only_dead_daemon_requires_maintenance_without_restarting_or_rewriting_cache(self):
        with tempfile.TemporaryDirectory(prefix='studio-v2-reuse-dead-owned-') as home:
            with socket.socket() as probe:
                probe.bind(('127.0.0.1', 0)); port = probe.getsockname()[1]
            hello, source, packed, _, _ = bundle(port)
            root = Path(home) / '.local/state/gpu-sampling-studio/ssh-services' / hello['profile_id']
            setup = Client(home, hello, source, packed); daily = None
            try:
                self.assertIsInstance(setup.start(), dict); setup.stop()
                self.assertEqual(len(self.owned_workers(root, port)), 1)
                self.stop_workers(root, port)
                before_cache = cache_evidence(root)
                guard = Path(home) / 'daily-guard.txt'
                daily = Client(home, {**hello, 'reuse_only': True}, source, packed, reuse_guard(guard))
                error = daily.start(); self.assertEqual(error[2]['code'], 'maintenance_required')
                self.assertEqual(error[2]['phase'], 'checking_health')
                self.assertEqual(daily.read(), ('EXITED', '-', {'reason': 'failed'})); daily.finish()
                self.assertEqual(daily.uploads, [])
                self.assertFalse(any(kind == 'WORKER_NEEDED' for kind, _ in daily.receipts))
                self.assertEqual(guard.read_text(), 'active\n')
                self.assertEqual(cache_evidence(root), before_cache)
                self.assertEqual(self.owned_workers(root, port), [])
            finally:
                setup.dispose()
                if daily: daily.dispose()
                self.stop_workers(root, port)

    def test_handoff_starts_only_verified_cached_worker_without_upload_or_runtime_changes(self):
        with tempfile.TemporaryDirectory(prefix='studio-v2-handoff-owned-') as home:
            with socket.socket() as probe:
                probe.bind(('127.0.0.1', 0)); port = probe.getsockname()[1]
            hello, source, packed, _, _ = bundle(port)
            root = Path(home) / '.local/state/gpu-sampling-studio/ssh-services' / hello['profile_id']
            clients = []
            try:
                setup = Client(home, hello, source, packed); clients.append(setup)
                health = setup.start(); setup.stop()
                before_cache = cache_evidence(root)
                before_workers = self.owned_workers(root, port)
                live = Client(home, {**hello, 'reuse_only': True, 'start_cached': True}, source, packed); clients.append(live)
                self.assertEqual({k: v for k, v in live.start().items() if k != "locations"}, {k: v for k, v in health.items() if k != "locations"})
                self.assertEqual(live.uploads, [])
                self.assertEqual(self.owned_workers(root, port), before_workers)
                live.stop(); self.stop_workers(root, port)
                self.assertEqual(self.owned_workers(root, port), [])
                restarted = Client(home, {**hello, 'reuse_only': True, 'start_cached': True}, source, packed); clients.append(restarted)
                self.assertEqual({k: v for k, v in restarted.start().items() if k != "locations"}, {k: v for k, v in health.items() if k != "locations"})
                self.assertEqual(restarted.uploads, [])
                self.assertEqual(cache_evidence(root), before_cache)
                self.assertEqual(len(self.owned_workers(root, port)), 1)
                self.assertEqual(restarted.request('/api/health')['status'], 200)
                restarted.stop()
            finally:
                for client in clients: client.dispose()
                self.stop_workers(root, port)

    def test_cached_start_flag_requires_reuse_mode(self):
        with tempfile.TemporaryDirectory(prefix='studio-v2-invalid-start-owned-') as home:
            hello, source, packed, _, _ = bundle(); hello['start_cached'] = True
            client = Client(home, hello, source, packed)
            try:
                self.assertEqual(client.start()[2]['code'], 'invalid_hello')
                self.assertEqual(client.uploads, [])
                self.assertEqual(client.read(), ('EXITED', '-', {'reason': 'failed'})); client.finish()
            finally: client.dispose()

    def test_cached_helper_is_never_executed_without_its_full_hash(self):
        hello, source, packed, _, _ = bundle()
        with tempfile.TemporaryDirectory(prefix='studio-v2-owned-') as home:
            folder = Path(home) / '.local/state/gpu-sampling-studio/ssh-transport-v2' / hello['transport_sha256']
            folder.mkdir(parents=True, mode=0o700)
            (folder / 'bridge.py').write_bytes(b'print("MUST_NOT_EXECUTE")'.ljust(len(source), b' '))
            client = Client(home, hello, source, packed)
            try:
                error = client.start(); self.assertEqual(error[2]['code'], 'transport_cache_invalid')
                self.assertEqual(client.read(), ('EXITED', '-', {'reason': 'failed'})); client.finish()
                self.assertNotIn(b'MUST_NOT_EXECUTE', b''.join(client.wire))
            finally: client.dispose()

    def test_corrupted_existing_worker_is_refused_without_overwrite_or_upload(self):
        hello, _, _, payload, files = bundle()
        legacy = bridge.legacy_transport(files)
        with tempfile.TemporaryDirectory(prefix='studio-v2-owned-') as home, patch.dict(os.environ, HOME=home):
            root, runtime = legacy['stage_runtime'](payload, files)
            item = runtime / 'bootstrap.py'; item.chmod(0o600); item.write_bytes(b'PRESERVE_CORRUPT_FIXTURE')
            with self.assertRaises(bridge.Failure) as observed:
                bridge.cached_files(hello, root)
            self.assertEqual(observed.exception.code, 'worker_cache_invalid')
            self.assertEqual(item.read_bytes(), b'PRESERVE_CORRUPT_FIXTURE')

    def test_gzip_bomb_trailing_stream_and_wrong_manifest_are_bounded_before_staging(self):
        hello, _, _, payload, _ = bundle()
        for raw, packed, declared in [(b'x' * 1000000, gzip.compress(b'x' * 1000000), 32),
                                      (b'{}', gzip.compress(b'{}') + gzip.compress(b'{}'), 2)]:
            h = {**hello, 'worker_size': declared, 'worker_sha256': hashlib.sha256(raw[:declared]).hexdigest(),
                 'worker_gzip_size': len(packed), 'worker_gzip_sha256': hashlib.sha256(packed).hexdigest()}
            replies = iter([('INSTALL', str(i), {'chunk': base64.b64encode(packed[a:a + 2048]).decode()})
                            for i, a in enumerate(range(0, len(packed), 2048))] +
                           [('INSTALL_END', '-', {'encoding': 'gzip', 'size': len(packed), 'sha256': h['worker_gzip_sha256'],
                                                  'uncompressed_size': declared, 'uncompressed_sha256': h['worker_sha256']})])
            with self.assertRaises(bridge.Failure) as observed: bridge.receive_bundle(h, lambda: next(replies), lambda *_: None)
            self.assertEqual(observed.exception.code, 'worker_hash_mismatch')
        bad = copy.deepcopy(payload); bad['files'][0]['path'] = '../outside.py'
        with self.assertRaises(bridge.Failure): bridge.validate_manifest(bad, hello)

    def test_unsupported_python_and_missing_sqlite_end_with_fixed_safe_error_then_exit(self):
        hello, source, packed, _, _ = bundle()
        for prefix, code in [('import pathlib,sys;sys.version_info=(3,8,99)\n', 'python_unsupported'),
                             ('import sys;sys.modules["sqlite3"]=None\n', 'sqlite_unavailable')]:
            with tempfile.TemporaryDirectory(prefix='studio-v2-owned-') as home:
                client = Client(home, hello, source, packed, prefix)
                try:
                    observed = client.read(); self.assertEqual(observed[0], 'ERROR'); self.assertEqual(observed[2]['code'], code)
                    self.assertEqual(observed[2]['phase'], 'waiting_python')
                    self.assertEqual(client.read(), ('EXITED', '-', {'reason': 'failed'})); client.finish()
                    self.assertFalse((Path(home) / '.local').exists())
                finally: client.dispose()

    def test_known_os_failure_has_no_exception_text_secret_or_traceback_and_final_exit(self):
        hello, _, packed, _, _ = bundle()
        source = b'import errno\ndef run(*args):raise OSError(errno.ENOSPC,"SECRET-CREDENTIAL /private/path")\n'
        h = {**hello, 'transport_size': len(source), 'transport_sha256': hashlib.sha256(source).hexdigest()}
        with tempfile.TemporaryDirectory(prefix='studio-v2-owned-') as home:
            client = Client(home, h, source, packed)
            try:
                observed = client.start(); self.assertEqual(observed[2]['code'], 'storage_unavailable')
                self.assertEqual(observed[2]['errno'], 28)
                self.assertEqual(client.read(), ('EXITED', '-', {'reason': 'failed'})); client.finish()
                exposed = json.dumps([decode(line) for line in client.wire])
                self.assertNotIn('SECRET', exposed); self.assertNotIn('/private/path', exposed)
            finally: client.dispose()

    def test_writable_home_is_not_chmodded_or_accepted(self):
        hello, source, packed, _, _ = bundle()
        with tempfile.TemporaryDirectory(prefix='studio-v2-owned-') as home:
            os.chmod(home, 0o770); client = Client(home, hello, source, packed)
            try:
                observed = client.start(); self.assertEqual(observed[2]['code'], 'namespace_unsafe')
                self.assertEqual(client.read(), ('EXITED', '-', {'reason': 'failed'})); client.finish()
                self.assertEqual(os.stat(home).st_mode & 0o777, 0o770)
            finally: client.dispose()

    def test_wrong_socket_owner_still_receives_zero_authentication_bytes(self):
        hello, _, _, _, files = bundle(); legacy = bridge.legacy_transport(files)
        with tempfile.TemporaryDirectory(prefix='studio-v2-owned-') as home, socket.socket() as listener:
            listener.bind(('127.0.0.1', 0)); listener.listen(1); observed = []
            def accept():
                conn, _ = listener.accept()
                with conn: observed.append(conn.recv(4096))
            thread = threading.Thread(target=accept); thread.start()
            with self.assertRaises(bridge.Failure) as error:
                bridge.forward(legacy, Path(home), listener.getsockname()[1], {'method': 'GET', 'target': '/api/health'})
            thread.join(3); self.assertEqual(observed, [b'']); self.assertEqual(error.exception.code, 'worker_identity_unavailable')

    def test_tty_preflight_failure_and_cancel_restore_echo_before_final_control(self):
        import pty, termios
        for prefix, action in [('import pathlib,sys;sys.version_info=(3,8,99)\n', None), ('', 'cancel')]:
            with tempfile.TemporaryDirectory(prefix='studio-v2-owned-') as home:
                master, slave = pty.openpty(); original = termios.tcgetattr(slave)
                child = subprocess.Popen([sys.executable, '-I', '-u', '-c', prefix + (TRANSPORT / 'bootstrap.py').read_text(), NONCE],
                                         stdin=slave, stdout=slave, stderr=subprocess.PIPE, env={**os.environ, 'HOME': home})
                try:
                    output = bytearray()
                    while child.poll() is None:
                        if select.select([master], [], [], 3)[0]:
                            output.extend(os.read(master, 65536))
                            if action and b':BOOTSTRAP_READY:' in output:
                                os.write(master, frame('STOP', 'owned-cancel', {})); action = None
                        elif child.poll() is None: self.fail('Owned TTY preflight timed out')
                    child.wait(timeout=3)
                    while select.select([master], [], [], .1)[0]: output.extend(os.read(master, 65536))
                    self.assertEqual(termios.tcgetattr(slave), original)
                    cleared = b'\x1b[2J\x1b[3J\x1b[H'
                    self.assertTrue(bytes(output).startswith(cleared))
                    lines = [decode(line + b'\n') for line in bytes(output)[len(cleared):].splitlines() if line]
                    self.assertIn(lines[-1][0], ('EXITED', 'STOPPED')); self.assertEqual(child.stderr.read(), b'')
                finally:
                    if child.poll() is None: child.kill(); child.wait(timeout=3)
                    child.stderr.close(); os.close(master); os.close(slave)

    def assert_tty_reuse_stop(self, home, hello):
        import pty, termios
        master, slave = pty.openpty(); original = termios.tcgetattr(slave)
        guard = Path(home) / 'tty-daily-guard.txt'
        child = subprocess.Popen([sys.executable, '-I', '-u', '-c', reuse_guard(guard) +
                                 (TRANSPORT / 'bootstrap.py').read_text(), NONCE],
                                 stdin=slave, stdout=slave, stderr=subprocess.PIPE,
                                 env={**os.environ, 'HOME': str(home), 'PYTHONDONTWRITEBYTECODE': '1'})
        pending = bytearray(); cleared = b'\x1b[2J\x1b[3J\x1b[H'
        def read():
            deadline = time.monotonic() + 35
            while b'\n' not in pending:
                remaining = deadline - time.monotonic()
                self.assertGreater(remaining, 0, 'Owned reuse TTY timed out')
                if select.select([master], [], [], remaining)[0]: pending.extend(os.read(master, 65536))
            line, _, rest = pending.partition(b'\n'); pending[:] = rest
            return decode(line.removeprefix(cleared) + b'\n')
        try:
            self.assertEqual(read()[0], 'BOOTSTRAP_READY')
            os.write(master, frame('HELLO', '-', hello)); fragments = bytearray()
            while True:
                kind, _, value = read()
                self.assertNotIn(kind, ('TRANSPORT_NEEDED', 'WORKER_NEEDED', 'ERROR'))
                if kind == 'FRAGMENT':
                    self.assertEqual(value['kind'], 'READY'); fragments.extend(base64.b64decode(value['chunk']))
                    if value['last']: break
            self.assertEqual(json.loads(fragments)['runtime_id'], hello['expected_runtime_id'])
            self.assertNotEqual(termios.tcgetattr(slave), original)
            os.write(master, frame('STOP', 'owned-tty-stop', {}))
            self.assertEqual(read(), ('STOPPED', 'owned-tty-stop', {})); child.wait(timeout=5)
            self.assertEqual(termios.tcgetattr(slave), original)
            self.assertEqual(child.stderr.read(), b''); self.assertEqual(guard.read_text(), 'active\n')
            self.assertEqual(pending, b'')
            # The restored line discipline accepts and echoes ordinary terminal
            # input after STOP; no service protocol or shell is replayed.
            os.write(master, b'OWNED_TERMINAL_INPUT_RESTORED\n')
            self.assertTrue(select.select([master], [], [], 3)[0])
            self.assertIn(b'OWNED_TERMINAL_INPUT_RESTORED', os.read(master, 4096))
        finally:
            if child.poll() is None: child.kill(); child.wait(timeout=5)
            child.stderr.close(); os.close(master); os.close(slave)

    @staticmethod
    def owned_workers(root, port):
        owned = []
        for proc in Path('/proc').iterdir():
            if not proc.name.isdigit(): continue
            try:
                argv = (proc / 'cmdline').read_bytes().decode().rstrip('\0').split('\0')
                controller = ['-m', 'studio_worker.server', '--root', str(root), '--port', str(port)]
                if proc.stat().st_uid == os.getuid() and argv[1:] in (controller, [*controller, '--ssh-authority-v2']):
                    owned.append((proc, (proc / 'stat').read_text().rsplit(')', 1)[1].split()[19]))
            except (OSError, ValueError, UnicodeError): pass
        return owned

    @classmethod
    def stop_workers(cls, root, port):
        for proc, start in cls.owned_workers(root, port):
            if proc.stat().st_uid == os.getuid() and (proc / 'stat').read_text().rsplit(')', 1)[1].split()[19] == start:
                os.kill(int(proc.name), signal.SIGTERM)
        deadline = time.monotonic() + 5
        while cls.owned_workers(root, port) and time.monotonic() < deadline: time.sleep(.05)
        assert not cls.owned_workers(root, port), 'Owned fixture worker cleanup failed'


if __name__ == '__main__':
    unittest.main(verbosity=2)
