"""Reproducible properties for historical worker fixes at their production entry points."""

import ast
import base64
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, closing
from importlib.util import module_from_spec, spec_from_file_location
import io
import json
from hashlib import sha256
import os
from pathlib import Path
import random
import shlex
import shutil
import sqlite3
import string
import subprocess
import sys
import tempfile
import threading
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import uuid
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from studio_worker.compute.cluster import batch_script, private_copy_rows, resources
from studio_worker.compute.registrations import RegistrationsMixin
from studio_worker.compute.service import Service
from studio_worker.infrastructure.store import Store
from studio_worker.tools.adapters import Adapter, run_process_env
from studio_worker.tools import environment_api
from studio_worker.tools.declarations import DeclarationError, bind_operation
from studio_worker.compute.compute_setup import adopt
from studio_worker.compute.runtime_guides import RuntimeGuides
import test_compute_setup as setup_fixture
import test_desktop_launcher_install as desktop_install_fixture
import test_environment_api as environment_fixture
import test_environment_api_public_driver as public_driver_fixture
import test_source_read_recovery as source_fixture
from studio_worker.transport import mcp
from studio_worker.transport.routes import dispatch, parse_gpu_rows
from studio_worker.transport.runtime_projection import result_for_agent
from studio_worker.transport.task_schema import validate_task
import test_scheduler_isolation as scheduler_fixture
import test_execution_findings as export_fixture


def generated():
    seed = int(os.environ.get("STUDIO_PROPERTY_SEED", "3737137760"), 0)
    selection = os.environ.get("STUDIO_PROPERTY_CASE")
    indexes = range(64) if selection is None else (int(selection),)
    if not 0 <= seed <= 0xFFFFFFFF or any(not 0 <= index < 64 for index in indexes):
        raise ValueError("Invalid property seed or case")
    for index in indexes:
        yield seed, index, random.Random(seed + (index + 1) * 0x9E3779B1)


def worker_install_fixture(directory, index, rng):
    worker = Path(__file__).resolve().parents[1]
    source = directory / 'source'
    package = source / 'studio_worker'
    package.mkdir(parents=True)
    runtime = directory / 'worker'
    runtime.mkdir()
    database = runtime / 'worker.sqlite'
    with closing(sqlite3.connect(database)) as store, store:
        store.execute('CREATE TABLE run_fixture (id TEXT)')
        store.execute('INSERT INTO run_fixture VALUES (?)', (f'original-job-{index}',))
    origin = f'ORIGINAL = {rng.randrange(100_000, 999_999)}\n'.encode('ascii')
    relative = f'studio_worker/module_{rng.randrange(100_000):05d}.py'
    (source / relative).write_bytes(origin)
    (source / 'bootstrap.py').write_bytes(b'# isolated worker fixture\n')
    for name in ('engine_contracts.json', 'tool_package.schema.json'):
        (package / name).write_bytes(b'{}')
    for name in ('install.py', 'runtime_resources.py'):
        shutil.copyfile(worker / name, source / name)
    arguments = [str(source / 'install.py'), '--source', str(source), '--root', str(runtime)]
    return arguments, runtime, relative, origin


class HistoricalWorkerProperties(unittest.TestCase):
    @unittest.skipUnless(sys.platform == 'linux', 'Requires a locally delegated Linux cgroup v2 subtree')
    def test_preflight_allocation_failure_removes_empty_cgroup_without_a_kill(self):
        from studio_worker.compute import local_resources

        try:
            delegated = local_resources.delegated_root()
        except ValueError as error:
            self.skipTest(str(error))
        owned = delegated / ('aimlab-test-' + uuid.uuid4().hex)
        owned.mkdir()
        write_text, check_access = Path.write_text, os.access
        try:
            (owned / 'cgroup.subtree_control').write_text('+cpu +memory')
            for seed, index, rng in generated():
                with self.subTest(seed=seed, case=index), tempfile.TemporaryDirectory() as directory:
                    store = Store(Path(directory) / 'worker')
                    environment = {'id': 'cpu'}
                    caps = {'cpus': rng.randint(1, 3), 'memory_mb': rng.randint(32, 128)}
                    store.put('project', {'id': 'project', 'policy': {'engines': ['trajectory.density'],
                        'environments': ['cpu'], 'max_seconds': 10, 'local_compute': {'purpose': 'compute', **caps}}})
                    store.put('environment', environment)
                    store.db.close()
                    run = {'id': f'run-{index}', 'project_id': 'project', 'engine': 'trajectory.density',
                           'environment_id': 'cpu', 'environment_snapshot': environment,
                           'local_purpose': 'compute', 'local_resources': caps, 'max_seconds': 1}
                    denied_limits = index % 2 == 0
                    calls = []

                    def is_test_leaf(path):
                        return Path(path).parent.parent.parent == owned

                    def refuse_write(path, value, *args, **kwargs):
                        if is_test_leaf(path):
                            if path.name == 'memory.max' and denied_limits:
                                raise PermissionError('configured memory limit is unavailable')
                            if path.name == 'cgroup.kill':
                                calls.append(path)
                                raise PermissionError('kill interface is unavailable')
                        return write_text(path, value, *args, **kwargs)

                    def access(path, mode):
                        if is_test_leaf(path) and Path(path).name == 'cgroup.kill':
                            return False
                        return check_access(path, mode)

                    try:
                        expected = 'configured memory limit' if denied_limits else 'needs delegated process placement'
                        with patch.object(local_resources, 'delegated_root', return_value=owned), \
                             patch.object(local_resources.os, 'access', access), patch.object(Path, 'write_text', refuse_write):
                            with self.assertRaisesRegex((PermissionError, ValueError), expected):
                                with local_resources.resource_scope(run, store.root):
                                    self.fail('no workload may be started after the failed controls check')
                        self.assertEqual(calls, [])
                        self.assertFalse(any(leaf.is_dir() for group in owned.iterdir() if group.is_dir()
                                             for leaf in group.iterdir()), 'the kernel can remove an empty owned leaf')
                    finally:
                        for group in owned.iterdir():
                            if group.is_dir():
                                for leaf in group.iterdir():
                                    if leaf.is_dir():
                                        self.assertFalse((leaf / 'cgroup.procs').read_text().strip())
                                        leaf.rmdir()
                                group.rmdir()
        finally:
            owned.rmdir()

    def test_wsl_install_only_attests_to_the_unmodified_runtime(self):
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index), tempfile.TemporaryDirectory() as directory:
                arguments, root, relative, origin = worker_install_fixture(Path(directory), index, rng)

                def install(*, check=True):
                    return subprocess.run([sys.executable, '-B', *arguments], check=check,
                                          capture_output=True, text=True, timeout=10)

                receipt = json.loads(install().stdout)
                target = Path(receipt['path'])
                module = target / relative
                subprocess.run([sys.executable, '-c', f'import studio_worker.{module.stem}'], cwd=target,
                               env={**os.environ, 'PYTHONDONTWRITEBYTECODE': ''},
                               check=True, capture_output=True, timeout=10)
                self.assertTrue(list((module.parent / '__pycache__').glob('*.pyc')))
                self.assertEqual(json.loads(install().stdout), receipt, 'a regular Python cache allows reuse')
                job_database = (root / 'worker.sqlite').read_bytes()

                mode = index % 6
                if mode == 0:
                    module.write_bytes(origin.replace(b'ORIGINAL', b'MODIFIED'))
                elif mode == 1:
                    module.unlink()
                elif mode == 2:
                    (target / 'extra.py').write_bytes(b'# unsigned extension\n')
                elif mode == 3:
                    (target / 'runtime.json').write_text(json.dumps({**receipt, 'files': -1}), encoding='utf-8')
                elif mode == 4:
                    (target / 'runtime.json').unlink()
                elif os.name == 'posix':
                    module.unlink()
                    module.symlink_to(Path(arguments[0]).parent / relative)
                else:
                    module.unlink()
                    module.mkdir()

                refused = install(check=False)
                self.assertNotEqual(refused.returncode, 0, 'the preexisting runtime is no longer the claimed release')
                self.assertIn('Worker runtime does not match the bundled release', refused.stderr)
                self.assertFalse(refused.stdout, 'no launch location is emitted')
                self.assertEqual((root / 'worker.sqlite').read_bytes(), job_database)
                self.assertTrue(target.is_dir(), 'the existing runtime is preserved for the active or original worker')
                self.assertEqual(list(target.parent.glob('staging-*')), [])
                self.assertEqual((Path(arguments[0]).parent / relative).read_bytes(), origin)

    @unittest.skipUnless(os.name == 'posix', 'Uses the Linux directory rename collision and two real installer processes')
    def test_wsl_install_concurrent_publishers_reuse_one_valid_release(self):
        wait_for_winner = '''
from pathlib import Path
import runpy, sys, time

rename = Path.rename
ready, proceed = map(Path, sys.argv[1:3])
sys.argv = sys.argv[3:]
sys.path.insert(0, str(Path(sys.argv[0]).parent))
def after_winner(self, target):
    ready.touch()
    until = time.monotonic() + 10
    while not proceed.exists():
        if time.monotonic() >= until:
            raise RuntimeError('publisher fixture did not advance')
        time.sleep(.005)
    return rename(self, target)

Path.rename = after_winner
runpy.run_path(sys.argv[0], run_name='__main__')
'''
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index), tempfile.TemporaryDirectory() as directory:
                work = Path(directory)
                arguments, root, relative, origin = worker_install_fixture(work, index, rng)
                ready, proceed = work / 'ready', work / 'proceed'
                with subprocess.Popen([sys.executable, '-B', '-c', wait_for_winner, str(ready), str(proceed), *arguments],
                                      stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as late:
                    try:
                        until = time.monotonic() + 10
                        while not ready.exists() and late.poll() is None and time.monotonic() < until:
                            time.sleep(.005)
                        self.assertTrue(ready.exists(), 'the first installer must stage before a second process publishes')
                        early = subprocess.run([sys.executable, '-B', *arguments], check=True,
                                               capture_output=True, text=True, timeout=10)
                    finally:
                        proceed.touch()
                    stdout, stderr = late.communicate(timeout=12)

                self.assertEqual(late.returncode, 0, stderr)
                winner = json.loads(early.stdout)
                self.assertEqual(json.loads(stdout), winner)
                target = Path(winner['path'])
                self.assertEqual(list((root / 'runtimes').iterdir()), [target])
                self.assertEqual((target / relative).read_bytes(), origin)

    def test_named_authoring_imports_keep_distinct_assets_for_identical_content(self):
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index), tempfile.TemporaryDirectory() as directory, ExitStack() as cleanup:
                root = Path(directory)
                worker = Service(root / 'worker', schedule=False)
                cleanup.callback(worker.store.db.close)
                cleanup.callback(worker.close)
                body = {'workspace_id': 'owned-task', 'name': 'Explicit selected input fixture'}

                def request(**options):
                    return dispatch(worker, 'POST', '/api/authoring/context', {**body, **options}, admin=True)

                context = request()
                project = context['project']['id']
                content = rng.randbytes(rng.randrange(1, 400))
                checksum = sha256(content).hexdigest()
                names = [f'{prefix}-{rng.randrange(100_000):05d}{rng.choice((".dat", ".pt", ".xyz"))}'
                         for prefix in ('one', 'two')]
                sources = [root / name for name in names]
                for source in sources:
                    source.write_bytes(content)
                paths = [str(source) for source in sources]

                # A legacy row has a stable ID that prior selectors may still reference.
                legacy = None
                mode = index % 3
                if mode == 1:
                    legacy = 'import-' + project + '-' + checksum[:16]
                    first = Path(context['input_root']) / ('import-' + checksum[:16]) / names[0]
                    first.parent.mkdir()
                    first.write_bytes(content)
                    worker.store.put('artifact', {'id': legacy, 'project_id': project,
                        'name': first.name, 'path': str(first), 'kind': 'input', 'sha256': checksum,
                        'size': len(content), 'metadata': {'source': paths[0]}})

                rng.shuffle(paths)
                if mode == 2:
                    with ThreadPoolExecutor(max_workers=2) as clients:
                        responses = list(clients.map(lambda path: request(project_id=project, selected_paths=[path]), paths))
                    imports = [item for response in responses for item in response['imports']]
                else:
                    imports = request(project_id=project, selected_paths=paths)['imports']
                self.assertEqual({Path(item['path']).name for item in imports}, set(names))
                self.assertTrue(all(item['sha256'] == checksum and item['status'] == 'passed' for item in imports))

                listed = request(project_id=project)
                by_path = {asset['path']: asset for asset in listed['assets']}
                self.assertEqual(set(by_path), {item['path'] for item in imports})
                self.assertEqual(len({asset['id'] for asset in by_path.values()}), len(names))
                if legacy:
                    self.assertEqual(by_path[str(first)]['id'], legacy)
                for path, asset in by_path.items():
                    self.assertEqual(Path(path).read_bytes(), content)
                    self.assertEqual(worker.store.get('artifact', asset['id'])['path'], path)
                replayed = request(project_id=project, selected_paths=list(reversed(paths)))
                self.assertEqual({asset['path']: asset['id'] for asset in replayed['assets']},
                                 {path: asset['id'] for path, asset in by_path.items()})

    def test_39bfe1aa_cancellation_during_snapshot_verification_stays_cancelled(self):
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index), tempfile.TemporaryDirectory() as root, ExitStack() as cleanup:
                target = f"selected-{index}-{rng.randrange(10_000)}"
                directory = Path(root) / target
                directory.mkdir()
                scheduler = scheduler_fixture._Scheduler(root)
                cleanup.callback(scheduler.close)
                scheduler.store.add_run(scheduler_fixture._queued_run(target, directory, rng.randrange(8)))
                verified = []

                def cancel_during_verification(run):
                    verified.append(run["id"])
                    self.assertEqual(scheduler.store.run(target)["status"], "queued")
                    scheduler.store.update(run, status="cancelled")

                scheduler.verify_snapshot = cancel_during_verification
                module = scheduler_fixture.scheduler_module
                cleanup.enter_context(patch.object(module.subprocess, "Popen", return_value=scheduler_fixture._FakeProcess()))
                cleanup.enter_context(patch.object(module, "identity", return_value={"pid": 42, "start": "fixture", "boot": "fixture"}))
                scheduler.tick()
                self.assertEqual(verified, [target])
                self.assertEqual(scheduler.store.run(target)["status"], "cancelled")
                self.assertNotIn(target, scheduler.processes)

    def test_65556652_legacy_form_save_keeps_the_saved_roadmap(self):
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index), tempfile.TemporaryDirectory() as directory, ExitStack() as cleanup:
                store = Store(directory)
                cleanup.callback(store.db.close)
                task_id = f"workflow-{index}"
                temperature = rng.randint(200, 600)
                roadmap = {"graph_revision": rng.randint(1, 60), "goals": [{"id": f"goal-{index}"}]}
                store.put("task-parameters", {
                    "id": task_id, "parameters": {"obsolete": index}, "roadmap": roadmap,
                })
                update = {"task_id": task_id, "name": "Existing workflow", "parameters": {"temperature": temperature},
                          "steps": [], "missing_fields": []}
                result = dispatch(SimpleNamespace(store=store), "POST", "/api/tasks/present", update, admin=True)
                self.assertEqual(result["parameters"], {"temperature": temperature})
                saved = store.get("task-parameters", task_id)
                self.assertEqual(saved["parameters"], {"temperature": temperature})
                self.assertEqual(saved.get("roadmap"), roadmap)

    def test_a29aae59_project_policy_validation_and_commit_hold_the_same_store_lock(self):
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index), tempfile.TemporaryDirectory() as directory, ExitStack() as cleanup:
                store = Store(directory)
                cleanup.callback(store.db.close)
                project = {"id": f"project-{index}", "name": "Fixture project",
                           "policy": {"engines": ["installation.check"], "gpus": [rng.randint(0, 7)],
                                      "max_seconds": rng.randint(1, 180), "input_roots": [directory]}}
                observations = []

                def concurrent_access():
                    entered = store.lock.acquire(blocking=False)
                    if entered:
                        store.lock.release()
                    return entered

                with ThreadPoolExecutor(max_workers=1) as pool:
                    def validate(candidate):
                        self.assertEqual(candidate["id"], project["id"])
                        observations.append(pool.submit(concurrent_access).result(timeout=5))

                    service = RegistrationsMixin()
                    service.store = store
                    service.clusters = SimpleNamespace(validate_project_policies=validate)
                    dispatch(service, "POST", "/api/projects", project, admin=True)
                    self.assertEqual(observations, [False])
                    self.assertTrue(pool.submit(concurrent_access).result(timeout=5))
                self.assertEqual(store.get("project", project["id"])["policy"]["gpus"], project["policy"]["gpus"])

    def test_65556652_cpu_only_process_environment_clears_inherited_gpu_visibility(self):
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index):
                selected_gpu = rng.randint(0, 7)
                inherited = ','.join(str(gpu) for gpu in rng.sample(range(8, 32), rng.randint(1, 4)))
                run = {'engine': rng.choice(('pygas.reweight', 'pygas.opes-reweight')), 'environment_snapshot': {}}
                with patch.dict(os.environ, {'CUDA_VISIBLE_DEVICES': inherited}):
                    cpu_only = run_process_env({**run, 'gpu': None})
                    gpu_run = run_process_env({**run, 'gpu': selected_gpu})
                    self.assertEqual(cpu_only['CUDA_VISIBLE_DEVICES'], '')
                    self.assertEqual(gpu_run['CUDA_VISIBLE_DEVICES'], str(selected_gpu))
                    self.assertEqual(os.environ['CUDA_VISIBLE_DEVICES'], inherited)

    def test_0316d1f1_install_propagates_proxy_or_stops_before_build(self):
        entry = desktop_install_fixture.entry
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index), tempfile.TemporaryDirectory() as directory:
                state = Path(directory)
                endpoint = f"http://install-fixture-{index}.invalid:{rng.randint(2000, 30000)}"
                config = {'desktop': {'install_dependencies': True}, '_config_path': str(state / 'config.json')}
                calls = []
                proxy_code = 0

                def run(argv, **options):
                    calls.append((argv, options))
                    if any('network-environment.mjs' in value for value in argv):
                        return subprocess.CompletedProcess(argv, proxy_code, json.dumps({'HTTPS_PROXY': endpoint}), '')
                    if '--studio-install-verify' in argv:
                        (state / 'desktop-install.json').write_text('{"status":"passed"}', encoding='utf-8')
                    return subprocess.CompletedProcess(argv, 0, '{"status":"allowed"}', '')

                with patch.object(entry.subprocess, 'run', side_effect=run):
                    result = entry.desktop(config, state)
                    self.assertEqual(result['status'], 'passed')
                    build_calls = [(argv, options) for argv, options in calls if argv[0].startswith('pnpm')]
                    self.assertEqual(len(build_calls), 2)
                    self.assertTrue(all(options.get('env', {}).get('HTTPS_PROXY') == endpoint for _, options in build_calls))

                    calls.clear()
                    proxy_code = rng.randint(1, 6)
                    blocked = entry.desktop(config, state)
                    self.assertEqual((blocked['status'], blocked['reason']), ('blocked', 'desktop_proxy_unavailable'))
                    self.assertFalse(any(argv[0].startswith('pnpm') for argv, _ in calls))



    def test_e78c7dd2_declared_inputs_bind_the_staged_name_and_leave_the_source_intact(self):
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index):
                suffix = f'{index}-{rng.randint(100, 999)}'
                port = f'data-{suffix}'
                extension = rng.choice(('xyz', 'yaml', 'dat'))
                staged_name = f'{port}.{extension}'
                original = f'/fixture/source {index}/acquired-file.{extension}'
                inputs = {staged_name: original}
                spec = {'inputs': inputs, 'parameters': {}}
                declaration = {'tool_id': 'fixture-tool', 'function': {
                    'entrypoint': 'unused.py',
                    'inputs': [{'id': port, 'required': True}],
                    'operation': {'command': ['{python}', '--input', '{' + port + '}']},
                }}
                result = bind_operation(declaration, spec, {'executables': {'python': '/fixture/python'}})
                self.assertEqual(result['argv'], ['/fixture/python', '--input', staged_name])
                self.assertEqual(spec, {'inputs': {staged_name: original}, 'parameters': {}})

    def test_bde10bbe_list_parameters_preserve_argument_order_and_boundaries(self):
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index):
                values = [rng.choice(('Si', 'Ge', 'N', 2, 20)) for _ in range(rng.randint(2, 8))]
                argument = 'selection'
                declaration = {'tool_id': 'fixture-tool', 'function': {
                    'entrypoint': 'unused.py',
                    'parameters': [{'id': argument, 'required': True}],
                    'operation': {'command': ['{python}', '--selection', '{selection}', '--report']},
                }}
                spec = {'inputs': {}, 'parameters': {argument: values}}
                environment = {'executables': {'python': '/fixture/python'}}
                result = bind_operation(declaration, spec, environment)
                self.assertEqual(result['argv'], ['/fixture/python', '--selection', *map(str, values), '--report'])
                declaration['function']['operation']['command'] = ['{python}', '--selection={selection}']
                with self.assertRaisesRegex(DeclarationError, 'Array parameter cannot be embedded'):
                    bind_operation(declaration, spec, environment)

    @unittest.skipUnless(sys.platform == 'linux', 'Linux SSH relay required')
    def test_eea5bbbf_native_relay_splits_output_below_the_console_carrier_width(self):
        source = Path(__file__).resolve().parents[3] / 'desktop/platform/terminal-service/native-ssh-relay.py'
        nonce = 'historical-fixture'
        prefix, suffix = f'__AIM_RELAY_{nonce}__:'.encode(), b':__AIM_END__'
        # The relay and its printf children are local. No SSH client, remote process or real input is used.
        with subprocess.Popen([sys.executable, '-u', str(source), nonce],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE) as relay:
            deadline = threading.Timer(15, relay.kill)
            deadline.start()
            observed_order = []

            def packet():
                while True:
                    line = relay.stdout.readline()
                    self.assertTrue(line, 'The local relay ended before returning all receipts')
                    frame = line.rstrip(b'\r\n')
                    if frame:
                        break
                if frame.startswith(prefix) and frame.endswith(suffix):
                    sequence, *values = json.loads(frame[len(prefix):-len(suffix)])
                    observed_order.append(sequence)
                    return values, len(frame)
                # Read legacy packets directly to observe their actual size on the same output channel.
                return json.loads(frame), len(frame)

            try:
                ready, _ = packet()
                self.assertEqual(ready, ['ready', nonce])
                for seed, index, rng in generated():
                    with self.subTest(seed=seed, case=index):
                        channel = f'case-{index}'
                        payload = rng.randbytes(rng.randint(800, 9500))
                        exit_code = rng.randint(0, 8)
                        encoded = ''.join(f'\\{byte:03o}' for byte in payload)
                        command = f"printf '%b' {shlex.quote(encoded)}; exit {exit_code}"
                        relay.stdin.write(json.dumps(['exec', channel, command]).encode() + b'\n')
                        relay.stdin.flush()
                        data = bytearray()
                        widths = []
                        while True:
                            (event, owner, *args), width = packet()
                            self.assertEqual(owner, channel)
                            if event == 'data':
                                widths.append(width)
                                data.extend(base64.b64decode(args[0], validate=True))
                            elif event == 'exit':
                                self.assertEqual(args, [exit_code])
                                break
                            else:
                                self.assertEqual(event, 'opened')
                        self.assertEqual(data, payload)
                        self.assertLess(max(widths), 500, 'The console must not wrap an individual output receipt')
                        self.assertGreater(len(widths), 1)
                self.assertGreater(len(observed_order), 1)
                self.assertEqual(observed_order, list(range(1, len(observed_order) + 1)))
            finally:
                relay.stdin.close()
                try:
                    relay.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    relay.kill()
                    relay.wait()
                deadline.cancel()

    def test_042d93c7_named_workspace_import_expands_the_workers_home_and_copies_exact_bytes(self):
        from studio_worker.server import dispatch
        from test_input_copies import WorkflowInputCopies

        fixture = WorkflowInputCopies()
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        workspace = dispatch(fixture.service, 'POST', '/api/studio-workspace/create',
                             {'id': 'workspace-property', 'name': 'Copy fixture', 'asset_mode': 'link'}, True)
        home = fixture.source.parent
        original_expand = Path.expanduser

        def expand(file):
            if file.parts and file.parts[0] == '~':
                return home.joinpath(*file.parts[1:])
            return original_expand(file)

        with patch.object(Path, 'expanduser', expand):
            for seed, index, rng in generated():
                with self.subTest(seed=seed, case=index):
                    filename = f'{rng.choice(["material", "样本 input", "trajectory"])}-{index}.xyz'
                    source = fixture.source / filename
                    content = f'1\nFixture {index} {rng.randint(0,99999)}\nH 0 0 0\n'.encode()
                    source.write_bytes(content)
                    saved = dispatch(fixture.service, 'POST', '/api/studio-workspace/import', {
                        'project_id': workspace['id'], 'source': '~/' + 'old sampling/' + filename, 'mode': 'copy',
                    }, True)
                    copy = Path(saved['path'])
                    self.assertEqual(copy.parent, Path(workspace['root']) / 'assets/structures')
                    self.assertEqual((saved['source'], saved['sha256'], saved['mode']), (str(source), sha256(content).hexdigest(), 'copy'))
                    self.assertEqual(copy.read_bytes(), content)
                    self.assertFalse(copy.is_symlink() or os.path.samefile(source, copy))
                    self.assertEqual(source.read_bytes(), content)
                    sources = fixture.service.store.get('project', workspace['id'])['policy']['input_roots']
                    self.assertEqual(sources, [workspace['root']])
                    self.assertEqual(fixture.service.store.runs(), [])

    def test_563a8c5e_worker_restores_the_same_runs_when_optional_sqlite_features_fail(self):
        from studio_worker.infrastructure import store as store_module
        from test_store_schema import _run

        original_connect = store_module._connect_worker_database
        with tempfile.TemporaryDirectory() as directory:
            for seed, index, rng in generated():
                with self.subTest(seed=seed, case=index):
                    root = Path(directory) / f'catalog-{index}'
                    missing_json = rng.choice([False, True])
                    denied = []

                    def authorize(action, first, second, _database, _trigger):
                        references_json = action == sqlite3.SQLITE_FUNCTION and second in ('json_extract', 'json_type', 'json_set')
                        if missing_json and references_json:
                            denied.append((action, first, second))
                            return sqlite3.SQLITE_DENY
                        return sqlite3.SQLITE_OK

                    class NoExpressionIndexes:
                        def __init__(self, db):
                            self.db = db

                        def __getattr__(self, name):
                            return getattr(self.db, name)

                        def check_statement(self, sql):
                            if 'CREATE INDEX' in sql and 'json_extract' in sql:
                                denied.append('expression index')
                                raise sqlite3.OperationalError('non-deterministic functions prohibited in index expressions')

                        def execute(self, sql, *args, **kwargs):
                            self.check_statement(sql)
                            return self.db.execute(sql, *args, **kwargs)

                        def executescript(self, sql):
                            self.check_statement(sql)
                            return self.db.executescript(sql)

                    def connect(*args, **kwargs):
                        db = original_connect(*args, **kwargs)
                        if missing_json:
                            db.set_authorizer(authorize)
                            return db
                        return NoExpressionIndexes(db)

                    records = [{**_run(f'record-{index}-{number}'), 'status': rng.choice(['draft', 'queued', 'running', 'unknown'])}
                               for number in range(rng.randint(3, 10))]
                    statuses = rng.sample(['draft', 'queued', 'running', 'unknown'], 2)
                    with patch.object(store_module, '_connect_worker_database', side_effect=connect):
                        store = store_module.Store(root)
                        try:
                            for record in records:
                                store.add_run(record)
                        finally:
                            store.db.close()
                        reopened = store_module.Store(root)
                        try:
                            expected = [record['id'] for record in records if record['status'] in statuses]
                            self.assertEqual([row['id'] for row in reopened.runs_by_status(*statuses, ascending=True)], expected)
                            self.assertEqual([row['id'] for row in reopened.runs_by_status(*statuses)], expected[::-1])
                            self.assertEqual(reopened.run(records[0]['id']), records[0])
                        finally:
                            reopened.db.close()
                    self.assertTrue(denied)

    def test_e549bfc8_ssh_observation_window_reuses_only_safe_receipts_after_eviction(self):
        path = Path(__file__).resolve().parents[3] / 'desktop/platform/terminal-service/python/bridge.py'
        spec = spec_from_file_location('historical_relay', path)
        transport = module_from_spec(spec)
        spec.loader.exec_module(transport)
        nonce = 'b' * 64
        health = {'name': 'gpu-sampling-studio', 'root': '/fixture', 'runtime': '/fixture/runtime',
                  'execution_policy': 'desktop-review-v1', 'hostname': 'fixture', 'uid': 1000,
                  'machineId': 'fixture', 'home': '/fixture'}

        class InlineThread:
            def __init__(self, *, target, args, daemon):
                self.target, self.args = target, args

            def start(self):
                self.target(*self.args)

        sync = SimpleNamespace(Lock=threading.Lock, Event=threading.Event,
                               Semaphore=threading.Semaphore, Thread=InlineThread)

        def packet(identifier, value):
            encoded = base64.b64encode(json.dumps(value).encode()).decode()
            return f'__STUDIO_SERVICE_V1__:{nonce}:REQUEST:{identifier}:{encoded}\n'.encode()

        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index):
                count = rng.randint(8192, 8250) if index % 16 == 0 else rng.randint(64, 110)
                read = {'method': 'GET', 'target': rng.choice(['/api/runs', '/api/cluster-runs']), 'mcp': False}
                write = {'method': 'POST', 'target': '/api/cluster/submit', 'data': {'run_id': f'inert-{index}'}, 'mcp': False}
                forwarded = []

                def forward(_legacy, _root, _port, value):
                    forwarded.append(value)
                    return {'status': 200, 'data': []}

                oldest = f'observe-run-{index}-0'
                stream = packet(f'original-write-{index}', write) + b''.join(
                    packet(f'observe-run-{index}-{number}', read) for number in range(count + 1))
                stream += packet(oldest, read)
                tail = packet(f'original-write-{index}', write) if rng.choice([True, False]) else packet(oldest, write)
                with patch.object(transport, 'sys', SimpleNamespace(stdin=SimpleNamespace(buffer=io.BytesIO(stream + tail)))), \
                     patch.object(transport, 'threading', sync), patch.object(transport, 'forward', forward):
                    with self.assertRaisesRegex(transport.Failure, 'protocol_failed'):
                        transport.relay_lane({'expected_runtime_id': 'a' * 20}, nonce, lambda *_: None, lambda: None,
                                             None, '/fixture', 23456, health, False)
                self.assertEqual(forwarded.count(write), 1)
                self.assertEqual(forwarded.count(read), count + 2)

    def test_56254b1c_packaged_pygas_reports_its_own_catalog_without_flat_shim_fallback(self):
        from studio_worker.tools import pygas_catalog
        from test_pygas_suite import CatalogTests

        root = CatalogTests.fixture(self)
        package = root / 'pygas'
        package.mkdir()
        (package / '__init__.py').write_text("raise RuntimeError('Catalog evaluation must stay static')\n", encoding='utf-8')
        (package / 'base').mkdir()
        (package / 'tools').mkdir()
        for path in (root / 'base').glob('*.py'):
            (package / 'base' / path.name).write_bytes(path.read_bytes())
        base_catalog = (root / 'tools/cv_bias_gui_server.py').read_text(encoding='utf-8')
        reader = package / 'tools/catalog.py'
        cls = package / 'base/colvar.py'
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index):
                name, width, weight = f'PackagedCV{index}', rng.randint(1, 12), rng.randint(1, 10_000) / 16
                line = rng.randint(1, 8)
                body = (f'class {name}:\n def __init__(self, weight: float={weight}): pass\n'
                        ' def forward(self, pos, cell): pass\n')
                cls.write_text('\n' * (line - 1) + body, encoding='utf-8')
                reader.write_text(base_catalog.replace("{'RealCV':1}", repr({name: width})), encoding='utf-8')
                receipt = pygas_catalog.catalog({'root': str(root)})
                entry, = receipt['catalog']['cv']
                self.assertEqual((entry['name'], entry['output_size']), (name, width))
                self.assertEqual(entry['params'][0]['default_value'], weight)
                self.assertEqual(entry['source'], {'name': 'pygas/base/colvar.py', 'line': line,
                                                   'sha256': sha256(cls.read_bytes()).hexdigest()})
                self.assertEqual(receipt['source']['files']['pygas/tools/catalog.py'], sha256(reader.read_bytes()).hexdigest())
                self.assertNotIn('tools/cv_bias_gui_server.py', receipt['source']['files'])
                reader.unlink()
                with self.assertRaisesRegex(ValueError, 'unavailable public catalog file'):
                    pygas_catalog.catalog({'root': str(root)})

    def test_ca74a5b2_formal_local_limits_need_confirmed_zero_swap(self):
        from studio_worker.compute import local_resources

        original_write = Path.write_text
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for seed, index, rng in generated():
                with self.subTest(seed=seed, case=index):
                    group = root / f'fixture-{index}'
                    group.mkdir()
                    limits = {'cpus': rng.randint(1, 10), 'memory_mb': rng.randint(128, 4096)}
                    scenario = rng.choice(['device', 'host-has-swap', 'host-no-swap', 'readback-lost', 'host-status-missing'])
                    swap, meminfo = group / 'memory.swap.max', group / 'meminfo'
                    if scenario in ('device', 'readback-lost'):
                        swap.write_text('max\n', encoding='utf-8')
                    if scenario in ('host-has-swap', 'host-no-swap'):
                        size = 0 if scenario == 'host-no-swap' else rng.randint(1, 10_000)
                        meminfo.write_text(f'MemTotal: 4194304 kB\nSwapTotal: {size} kB\n', encoding='utf-8')

                    def write(file, data, *args, **kwargs):
                        return len(data) if scenario == 'readback-lost' and file == swap else original_write(file, data, *args, **kwargs)

                    with patch.object(local_resources, '_MEMINFO', meminfo), patch.object(Path, 'write_text', write):
                        if scenario in ('device', 'host-no-swap'):
                            local_resources._limits(group, limits)
                        else:
                            message = 'did not confirm' if scenario == 'readback-lost' else 'needs a cgroup swap limit'
                            with self.assertRaisesRegex(ValueError, message):
                                local_resources._limits(group, limits)
                    if scenario == 'device':
                        self.assertEqual(swap.read_text().strip(), '0')
                    if scenario == 'host-no-swap':
                        self.assertFalse(swap.exists())
                    self.assertEqual((group / 'memory.max').read_text().strip(), str(limits['memory_mb'] * 1024**2))
                    self.assertEqual((group / 'cpu.max').read_text().strip(), f"{limits['cpus'] * 100000} 100000")

    def test_c9579ff2_cluster_draft_rejects_stale_revisions_and_reuses_only_the_winning_intent(self):
        from test_cluster import ClusterLifecycle, FakeSSH
        from studio_worker.infrastructure.run_state import RunIdempotencyConflict, RunRevisionConflict
        from studio_worker.server import dispatch

        fixture = ClusterLifecycle()
        fixture.setUp()
        self.addCleanup(fixture.tearDown)
        with ThreadPoolExecutor(max_workers=2) as pool:
            for seed, index, rng in generated():
                with self.subTest(seed=seed, case=index):
                    original = fixture.cluster.prepare(fixture.spec(idempotency_key=f'parent-{index}'))
                    identifier = original['id']
                    ready = fixture.cluster.validate(identifier)
                    revision = ready['action_revision']
                    different_revision = revision + rng.randint(1, 30)
                    choices = [{'name': f'Edit {index}-{option} {rng.randint(10,9999)}',
                                'idempotency_key': f'edit-{index}-{option}'} for option in range(2)]
                    rng.shuffle(choices)

                    def revise(changes, expected=revision):
                        return dispatch(fixture.service, 'POST', '/api/cluster/revise',
                                        {'run_id': identifier, 'expected_revision': expected, 'changes': changes}, True)

                    with self.assertRaises(RunRevisionConflict):
                        revise({'name': choices[0]['name']}, different_revision)
                    self.assertNotIn('superseded_by', fixture.cluster.raw(identifier))

                    def edit(changes):
                        try:
                            return changes, revise(changes)
                        except RunRevisionConflict:
                            return None

                    winners = [result for result in pool.map(edit, choices) if result is not None]
                    self.assertEqual(len(winners), 1)
                    changes, child = winners[0]
                    self.assertEqual(revise(changes)['id'], child['id'])
                    with self.assertRaises(RunIdempotencyConflict):
                        revise({**changes, 'name': changes['name'] + ' changed'})
                    self.assertEqual(fixture.cluster.raw(identifier)['superseded_by'], child['id'])
                    self.assertEqual(FakeSSH.calls, [])

    def test_ff7353ff_cluster_validation_keeps_a_mismatched_gpumd_input_in_draft(self):
        from test_cluster import ClusterLifecycle, FakeSSH

        fixture = ClusterLifecycle()
        fixture.setUp()
        self.addCleanup(fixture.tearDown)
        profile = fixture.cluster.register({'name': 'GPUMD property fixture', 'scheduler': 'lsf',
            'target': 'fixture@example.test', 'port': 22, 'ssh_client': '/usr/bin/ssh',
            'remote_root': '/tmp/studio-fixture', 'queue': 'fixture',
            'environment': {'executables': {'python': '/usr/bin/python3', 'gpumd': '/usr/bin/python3'}}})
        fixture.project['policy']['clusters'].append(profile['id'])
        fixture.service.register_project(fixture.project)
        (fixture.inputs / 'model.xyz').write_text('1\nfixture\nH 0 0 0\n', encoding='utf-8')
        (fixture.inputs / 'nep.txt').write_text('fixture potential\n', encoding='utf-8')
        files = {name: str(fixture.inputs / name) for name in ('run.in', 'model.xyz', 'nep.txt')}
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index):
                temperature, steps, timestep = rng.randint(120, 1200), rng.randint(50, 15000), rng.choice([.25, .5, 1, 2])
                (fixture.inputs / 'run.in').write_text(
                    f'potential nep.txt\ntime_step {timestep}\nensemble nvt_mttk temp {temperature} {temperature} tperiod 100\nrun {steps}\n',
                    encoding='utf-8')
                parameters = {'temperature': temperature, 'steps': steps, 'time_step_fs': timestep}
                spec = fixture.spec(engine='gpumd.md', cluster_id=profile['id'], inputs=files, parameters=parameters)
                good = fixture.cluster.prepare({**spec, 'idempotency_key': f'good-{index}'})
                self.assertEqual(fixture.cluster.validate(good['id'])['status'], 'ready')
                wrong = rng.choice(list(parameters))
                bad = fixture.cluster.prepare({**spec, 'idempotency_key': f'bad-{index}',
                    'parameters': {**parameters, wrong: parameters[wrong] + 1}})
                reason = 'Declared temperature differs' if wrong == 'temperature' else 'differs from run.in: ' + wrong
                with self.assertRaisesRegex(ValueError, reason):
                    fixture.cluster.validate(bad['id'])
                self.assertEqual(fixture.cluster.run(bad['id'])['status'], 'draft')
                self.assertEqual(FakeSSH.calls, [])

    def test_421e0c27_bootstrap_starts_the_verified_runtime_instead_of_inheriting_login_directory(self):
        from studio_worker.infrastructure.job_compatibility import CONTROLLER_LOCK_FD, UPGRADE_REVIEW_ENV
        from studio_worker.workspace.service_authority import controller_argv

        source = Path(__file__).resolve().parents[1] / 'bootstrap.py'
        syntax = ast.parse(source.read_text(encoding='utf-8'), filename=str(source))
        # Load the launcher definition, never bootstrap's top-level startup.
        definitions = [node for node in syntax.body
                       if isinstance(node, ast.FunctionDef) and node.name == 'start_controller']
        self.assertEqual(len(definitions), 1)
        launch = compile(ast.Module(body=definitions, type_ignores=[]), str(source), 'exec')
        executable = '/fixture/bin/python3'
        for seed, index, rng in generated():
            runtime = Path(f'/fixture/releases/{rng.randint(1, 9000)}/trusted-runtime-{index}')
            login = Path(f'/fixture/other-checkout-{index}')
            root = Path(f'/fixture/job state-{index}')
            port = rng.randint(1024, 65535)
            lock_fd, listener_fd = rng.sample(range(10, 128), 2)
            listener = SimpleNamespace(fileno=lambda: listener_fd)
            marker = f'case-{index}'
            inherited = {'PYTHONPATH': str(login), 'FIXTURE_MARKER': marker, UPGRADE_REVIEW_ENV: 'stale-review',
                         CONTROLLER_LOCK_FD: '3', 'STUDIO_SSH_LISTENER_FD': '4'}
            for protected, with_listener in ((False, False), (True, False), (True, True)):
                with self.subTest(seed=seed, case=index, protected=protected, listener=with_listener):
                    observed = []
                    log, process = object(), object()

                    def popen(argv, *, cwd=login, **options):
                        observed.append((argv, cwd, options))
                        return process

                    environ = inherited.copy()
                    namespace = {'os': SimpleNamespace(environ=environ), 'sys': SimpleNamespace(executable=executable),
                                 'subprocess': SimpleNamespace(Popen=popen, DEVNULL=subprocess.DEVNULL),
                                 'controller_argv': controller_argv, 'args': SimpleNamespace(port=port), 'root': root,
                                 'CONTROLLER_LOCK_FD': CONTROLLER_LOCK_FD, 'UPGRADE_REVIEW_ENV': UPGRADE_REVIEW_ENV}
                    exec(launch, namespace)
                    kwargs = {'lock_fd': lock_fd, 'protected': True} if protected else {}
                    if with_listener:
                        kwargs['listener'] = listener
                    result = namespace['start_controller'](runtime, log, **kwargs)

                    self.assertEqual(len(observed), 1)
                    self.assertIs(result, process)
                    command, directory, options = observed[0]
                    expected_argv = [executable, '-m', 'studio_worker.server', '--root', str(root), '--port', str(port)]
                    expected_env = {'PYTHONPATH': str(runtime), 'STUDIO_REQUIRE_TOOL_DECLARATIONS': '0',
                                    'FIXTURE_MARKER': marker}
                    expected_fds = []
                    if protected:
                        expected_argv.append('--ssh-authority-v2')
                        expected_env[CONTROLLER_LOCK_FD] = str(lock_fd)
                        expected_fds.append(lock_fd)
                    if with_listener:
                        expected_env['STUDIO_SSH_LISTENER_FD'] = str(listener_fd)
                        expected_fds.append(listener_fd)
                    self.assertEqual(command, expected_argv)
                    self.assertEqual(str(directory), str(runtime))
                    self.assertEqual(options['env'], expected_env)
                    self.assertEqual(environ, inherited)
                    self.assertCountEqual(options.get('pass_fds', ()), expected_fds)
                    self.assertTrue(options.get('close_fds', True))
                    self.assertEqual(options['stdin'], subprocess.DEVNULL)
                    self.assertIs(options['stdout'], log)
                    self.assertIs(options['stderr'], log)
                    self.assertTrue(options['start_new_session'])

    def test_d0e1fca2_legacy_prose_blockers_are_distinct_from_typed_parameter_keys(self):
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index):
                field = {'key': 'md.temperature', 'label': 'Temperature', 'type': 'number', 'required': True}
                items = [f'等待确认第 {index} 项的温度与单位。', 'md.structure_file', '确认采样步数？']
                rng.shuffle(items)
                draft = {'task_id': f'task-{index}', 'name': 'Workflow fixture',
                         'steps': [{'id': 'md', 'title': 'MD', 'fields': [field]}],
                         'parameters': {'md': {'temperature': rng.randint(100, 800)}}, 'missing_fields': items}
                before = json.dumps(draft, sort_keys=True)
                validate_task(draft)
                self.assertEqual(json.dumps(draft, sort_keys=True), before)
                with self.assertRaisesRegex(ValueError, 'Invalid missing requirement'):
                    validate_task({**draft, 'missing_fields': items + [rng.choice([' ', 'x' * 2001, None, 12])]})
                field['key'] = items[0] if items[0] != 'md.structure_file' else items[1]
                with self.assertRaisesRegex(ValueError, 'Invalid field key'):
                    validate_task(draft)

    @unittest.skipIf(os.name == 'nt', 'Native Windows cannot reproduce the POSIX snapshot identity used by the worker')
    def test_a8639708_reproduction_archive_uses_persisted_check_and_exact_log_bytes(self):
        fixture = export_fixture.ExecutionFindings()
        fixture.setUp()
        self.addCleanup(fixture.tearDown)
        self.addCleanup(fixture.doCleanups)
        executable = fixture.root / 'fixture-python.exe'
        executable.write_bytes(b'inert executable identity for archive preparation')
        executable.chmod(0o755)
        fixture.environment = fixture.service.register_environment({'name': 'archive fixture', 'executables': {'python': str(executable)}})
        project = fixture.service.store.get('project', fixture.project['id'])
        project['policy']['environments'].append(fixture.environment['id'])
        fixture.service.store.put('project', project)
        run = fixture.prepare()
        output = Path(run['directory']) / 'execution-check.json'
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index):
                observed, log_status = rng.choice([('passed', 'failed'), ('failed', 'passed')])
                log = json.dumps({'status': log_status, 'observed_in_log': index}).encode()
                output.write_bytes(log)
                check = {'status': observed, 'required': True, 'checked_at': rng.randint(1, 10_000),
                         'message': f'persisted observation {index}'}
                fixture.service.store.update(run, execution_check=check)
                bundle = fixture.service.export(run['id'])
                with zipfile.ZipFile(io.BytesIO(base64.b64decode(bundle['base64']))) as archive:
                    manifest = json.loads(archive.read('reproduction.json'))
                    self.assertEqual(manifest['execution']['execution_check'], check)
                    self.assertEqual(archive.read(output.name), log)
                    receipt = next(row for row in manifest['included_files'] if row['path'] == output.name)
                    self.assertEqual(receipt['sha256'], sha256(log).hexdigest())
                    self.assertEqual(manifest['run'], run['id'])

    def test_5d01f16d_public_driver_selectors_return_exact_observed_excerpts_in_request_order(self):
        fixture = public_driver_fixture.PublicDriverContract()
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index):
                ids = rng.sample(public_driver_fixture.NEW_IDS, rng.randint(1, 4))
                result = fixture.read(api_symbols=ids)
                excerpts = result["api_excerpts"]
                self.assertEqual(excerpts["evaluation"], "not_evaluated")
                self.assertEqual([item["symbol_id"] for item in excerpts["symbols"]], ids)
                for item in excerpts["symbols"]:
                    expected = fixture.manifest["contracts"][item["symbol_id"]]["excerpt_sha256"]
                    self.assertEqual(sha256(item["code"].encode()).hexdigest(), expected)
                    self.assertEqual(item["excerpt_sha256"], expected)

    def test_19adb665_scoped_environment_api_reads_preserve_authorization_and_current_scientific_state(self):
        fixture = environment_fixture.Tests()
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        symbols = ['pydyn/state.py::State.from_atoms', 'pydyn/dynamics/driver.py::Simulation.run',
                   'pydyn/sampling/runtime.py::SamplingConfig', 'pydyn/forces/hotpp_force.py::MiaoForceModel.build_input']
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index):
                authorization = fixture.project['policy']
                fixture.project['authoring_only'] = rng.choice([True, False])
                authorization['environments'] = rng.sample(['elsewhere-a', 'elsewhere-b', 'elsewhere-c'], rng.randint(0, 3)) + ['target']
                rng.shuffle(authorization['environments'])
                selectors = rng.sample(symbols, rng.randint(1, len(symbols)))
                before = json.dumps(fixture.service.store.data, sort_keys=True)
                result = fixture.read(api_symbols=selectors)
                self.assertEqual([row['symbol_id'] for row in result['api_excerpts']['symbols']], selectors)
                self.assertEqual(json.dumps(fixture.service.store.data, sort_keys=True), before)
                self.assertFalse((fixture.root / 'runs').exists())
                authorization['environments'].remove('target')
                fixture.error('access_denied', lambda: fixture.read(api_symbols=selectors))
                self.assertEqual(authorization['engines'], [])

    def test_ef151d2c_missing_registered_git_observation_never_calls_git_or_repairs_the_receipt(self):
        fixture = environment_fixture.Tests()
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index):
                receipt = RuntimeGuides(fixture.root / 'runtime-guides').read(fixture.env, 'pydyn.sampling')
                git = receipt['facts']['repositories']['pydyn']
                key, value = rng.choice([('status', 'not_run'), ('dirty', None), ('commit', 'f' * rng.randint(1, 39))])
                git[key] = value
                with patch.object(RuntimeGuides,'read',return_value=receipt), \
                        patch.object(environment_api,'git_identity',side_effect=AssertionError('Unexpected Git read')) as live, \
                        patch.object(RuntimeGuides,'record',side_effect=AssertionError('Unexpected receipt write')) as write:
                    fixture.error('source_git_observation_missing', fixture.read)
                live.assert_not_called()
                write.assert_not_called()

    def test_a5759aaf_source_contract_receipts_preserve_typed_keys_and_leave_default_expressions_unevaluated(self):
        fixture = source_fixture.SourceReadRecoveryTests()
        fixture.setUp()
        self.addCleanup(fixture.tearDown)
        selectors = ['hotpp/entrypoints/train.py::DefaultPara', 'hotpp/entrypoints/train.py::main']
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index):
                key, value = rng.randint(0, 20), rng.randint(-500, 500)
                source = f"DefaultPara = {{{key}: None, '{key}': {value}, 'deferred': uncalled_{index}()}}\ndef main(value=None):\n    return value\n"
                fixture.code.write_bytes(source.encode())
                ids = rng.sample(selectors, len(selectors))
                response, contract = fixture.call({'api_symbols': ids})
                self.assertFalse(response.get('isError'))
                excerpts = contract['public_api_contract']['api_excerpts']['symbols']
                defaults = next(row for row in excerpts if 'default_tree' in row)
                self.assertEqual(defaults['source']['sha256'], sha256(source.encode()).hexdigest())
                first, second, deferred = defaults['default_tree']['tree']['entries']
                self.assertEqual((first['key']['value'], first['value']['value']), (key, None))
                self.assertEqual((second['key']['value'], second['value']['value']), (str(key), value))
                self.assertEqual(deferred['value']['evaluation'], 'not_evaluated')

    def test_8d7a4a95_confirmed_installation_discovery_reuses_explicit_registration_without_granting_or_running(self):
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index):
                fixture = setup_fixture.ComputeSetup()
                fixture.setUp()
                try:
                    original = fixture.service.register_environment({**fixture.spec, 'id': f'manual-{index}',
                                                                      'name': f'Owned {rng.randint(1, 1000)}',
                                                                      'version': rng.randint(1, 50)})
                    request = {'identity':'snapshot', 'candidates':['candidate']}
                    for _ in range(rng.randint(1, 4)):
                        self.assertEqual(adopt(fixture.service, request)['environments'], [original])
                    self.assertEqual(fixture.service.store.list('environment'), [original])
                    self.assertEqual(fixture.service.store.list('project'), [])
                    self.assertEqual(fixture.service.store.runs(), [])
                finally:
                    fixture.tearDown()

    def test_0fbfff66_incompatible_native_loader_blocks_before_scientific_probe_dispatch(self):
        with tempfile.TemporaryDirectory() as directory:
            binary = Path(directory) / 'staged-engine'
            binary.write_bytes(b'\x7fELFfixture')
            for seed, index, rng in generated():
                with self.subTest(seed=seed, case=index):
                    version = f'GLIBC_2.{rng.randint(25, 45)}'
                    failure = SimpleNamespace(returncode=rng.randint(1, 7), stdout=f'{version} not found', stderr='')
                    adapter = Adapter('gpumd.sampling')
                    with patch.object(adapter,'executable',return_value=str(binary)), \
                            patch('studio_worker.tools.adapters.shutil.which',return_value='/usr/bin/ldd'), \
                            patch('studio_worker.tools.adapters.subprocess.run',return_value=failure) as loader, \
                            patch('studio_worker.tools.adapters.run_json') as scientific_probe:
                        with self.assertRaisesRegex(ValueError, f'Native ELF loader incompatible.*{version}'):
                            adapter.probe({})
                    loader.assert_called_once()
                    scientific_probe.assert_not_called()

    def test_72ecbef5_retention_preserves_the_latest_ordered_events_and_saved_runs(self):
        with tempfile.TemporaryDirectory() as root:
            store = Store(Path(root) / "retention")
            try:
                run = scheduler_fixture._running_run("observable-run", root)
                store.add_run(run)
                for seed, index, rng in generated():
                    with self.subTest(seed=seed, case=index):
                        store.prune_events(keep=0)
                        size = rng.randint(5, 31)
                        keep = rng.randint(0, size)
                        for event in range(size):
                            store.event(run["id"], {"position": event})
                        original = store.events()
                        self.assertEqual(len(original), size)
                        self.assertEqual(store.prune_events(keep=keep), size-keep)
                        expected = original[size-keep:]
                        self.assertEqual(store.events(), expected)
                        self.assertEqual(store.prune_events(keep=keep), 0)
                        if expected:
                            self.assertEqual(store.events(after=expected[0]["seq"]), expected[1:])
                        self.assertEqual(store.run(run["id"])["status"], run["status"])
            finally:
                store.db.close()

    def test_8acb76b2_observed_nonfinite_values_are_serialized_as_null_in_worker_state(self):
        with tempfile.TemporaryDirectory() as root:
            store = Store(root)
            try:
                for seed, index, rng in generated():
                    with self.subTest(seed=seed, case=index):
                        identifier = f"measurement-{index}"
                        values = [rng.choice([float("nan"),float("inf"),float("-inf")]),rng.uniform(-900, 900),rng.randint(-90,90)]
                        permutation = list(range(len(values)))
                        rng.shuffle(permutation)
                        received = {"id":identifier,"observations":{"energy":[values[i] for i in permutation]}}
                        expected = {"id":identifier,"observations":{"energy":[None if i==0 else values[i] for i in permutation]}}
                        store.put("synthetic-measurement",received)
                        store.event(identifier,{"measurement":received})
                        self.assertEqual(store.get("synthetic-measurement",identifier),expected)
                        self.assertEqual(store.events()[-1]["measurement"],expected)
                        self.assertEqual(store.events()[-1]["run"],identifier)
            finally:
                store.db.close()

    def test_57f7de1a_runtime_views_redact_source_location_and_require_the_exact_receipt(self):
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index):
                environment = f"registered-{index}"
                engine = rng.choice(["pydyn.md", "pydyn.sampling"])
                identifier = "".join(rng.choices(string.ascii_letters,k=rng.randint(2,40)))
                path = f"/fixture/private/{identifier}/pydyn/__init__.py"
                raw = {
                    "environment_id": environment, "engine":engine, "state":"observed", "scientific_status":"not_run",
                    "modules":{"pydyn":{"status":"passed","file":path,"unknown_future_field":"must not be projected"}},
                    "file_watch_inventory":[{"origin":path}],
                }
                receipt = sha256((json.dumps(raw, ensure_ascii=False,indent=2)+"\n").encode()).hexdigest()
                value = {"status":"observed","environment_id":environment,"engine":engine,"facts":raw,"receipt":receipt}
                args = {"environment_id":environment,"engine":engine}
                result = result_for_agent("read_runtime_guide",value,args)
                self.assertEqual(result["receipt"],receipt)
                self.assertEqual(result["facts"]["scientific_status"],"not_run")
                module=result["facts"]["modules"]["pydyn"]
                self.assertEqual(module["file_identity"]["path_sha256"],sha256(path.encode()).hexdigest())
                self.assertTrue(module["file_identity"]["redacted"])
                self.assertNotIn(path,json.dumps(result))
                self.assertNotIn("must not be projected",json.dumps(result))
                self.assertEqual(raw["modules"]["pydyn"]["file"],path)
                with self.assertRaisesRegex(ValueError,"selected identity"):
                    result_for_agent("read_runtime_guide",value,{**args,"environment_id":"other"})

    def test_088aa7a7_private_copy_selection_follows_the_real_run_inputs(self):
        root = Path(tempfile.gettempdir()).resolve() / "synthetic-private-copy-properties"
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index):
                count = rng.randint(2, 8)
                owners = [f"project-{index}-{i}" for i in range(count)]
                runs = [{"project_id": owner, "directory": str(root / "runs" / owner)} for owner in owners]
                rows = [{"project_id": owner, "entry_id": f"cv-{owner}", "paths": [str(root / "private" / f"{owner}.py")]} for owner in owners]
                selected = set(rng.sample(owners, rng.randint(0, count)))
                paths = [root / "public" / "curve.xyz", root / "runs" / (owners[0] + "-sibling") / "output.xyz"]
                for owner in (owner for owner in owners if owner in selected):
                    paths.append(rng.choice([root / "projects" / owner / "inputs" / "nested" / "model.xyz",
                                             root / "runs" / owner / "output.xyz", root / "private" / f"{owner}.py"]))
                rng.shuffle(paths)
                expected = [row for row in rows if row["project_id"] in selected]
                self.assertEqual(private_copy_rows(rows, paths, runs, root), expected)
                self.assertEqual(private_copy_rows(rows, paths[::-1], runs, root), expected)

    def test_70864167_pydyn_imports_must_match_the_requested_interpreter_and_source(self):
        root = Path(tempfile.gettempdir()).resolve() / "synthetic-pydyn-source-properties"
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index):
                target = root / f"source-{index}"
                environment = {"executables": {"python": sys.executable}, "repositories": {"pydyn": str(target)}}
                engine = rng.choice(["pydyn.md", "pydyn.sampling"])
                adapter = Adapter(engine)
                required = ["torch", "cupy", "ase", "pydyn"]
                modules = {module: {"status": "passed", "file": str(target / f"{module}.py")} for module in required}
                observed = {"scope": {"engine": engine}, "executable": sys.executable, "status": "passed", "modules": modules}
                self.assertEqual(adapter.pydyn_import_contract(environment, observed)["modules"], required)
                with self.assertRaisesRegex(ValueError, "different engine/interpreter"):
                    adapter.pydyn_import_contract(environment, {**observed, **rng.choice([
                        {"scope": {"engine": "gpumd.md"}}, {"executable": "/foreign/python"}])})
                missing = rng.choice(required)
                with self.assertRaisesRegex(ValueError, f"failed \\({missing}\\)"):
                    adapter.pydyn_import_contract(environment, {**observed, "modules": {**modules, missing: {"status": "blocked"}}})
                with self.assertRaisesRegex(ValueError, "differs from the explicitly registered source"):
                    foreign = {"status": "passed", "file": str(target.with_name(target.name + "-sibling") / "pydyn.py")}
                    adapter.pydyn_import_contract(environment, {**observed, "modules": {**modules, "pydyn": foreign}})

    def test_70ef342b_gpu_inventory_round_trips_names_and_nullable_counters(self):
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index):
                expected, lines = [], []
                for device_id in rng.sample(range(128), rng.randint(1, 8)):
                    names = ["GPU", *rng.choices(string.ascii_uppercase, k=rng.randint(1, 6))]
                    fields = ["memory_used", "memory_total", "utilization"]
                    values = [rng.choice([rng.randint(0, 24576), None]) for _ in fields]
                    expected.append(dict(id=device_id, name=", ".join(names), **dict(zip(fields, values))))
                    counters = [str(value) if value is not None else "[N/A]" for value in values]
                    lines.append(" ,  ".join([str(device_id), *names, *counters]))
                line_end = rng.choice(["\n", "\r\n"])
                self.assertEqual(parse_gpu_rows((line_end * 2).join(lines)), expected)
                with self.assertRaisesRegex(ValueError, "Unparseable"):
                    parse_gpu_rows(f"unavailable , {lines[0]}")

    def test_c73e29f3_slurm_generates_one_exact_qos_directive(self):
        profile = {"scheduler": "slurm", "queue": "fixture", "limits": {"cpus": 64, "gpus": 8, "memory_mb": 65536},
                   "environment": {"executables": {"python": "/usr/bin/python3"}}}
        draft = {"cluster_snapshot": profile, "job_name": "synthetic", "remote_directory": "~/work", "nonce": "synthetic",
                 "command": ["/usr/bin/python3", "simulation.py"]}
        for seed, index, rng in generated():
            with self.subTest(seed=seed, case=index):
                allowed = string.ascii_letters + string.digits + "_"
                qos = rng.choice(allowed) + "".join(rng.choices(allowed + "-.", k=rng.randrange(128)))
                requested = {"cpus": rng.randint(1, 64), "gpus": rng.randint(0, 8), "memory_mb": rng.randint(1, 65536)}
                seconds = rng.randint(1, 3600)
                reviewed = resources({**requested, "qos": qos}, profile, seconds)
                script = batch_script({**draft, "resources": reviewed})
                self.assertEqual([line for line in script.splitlines() if line.startswith("#SBATCH --qos")], ["#SBATCH --qos=" + qos])
                without_qos = resources(requested, profile, seconds)
                self.assertNotIn("#SBATCH --qos", batch_script({**draft, "resources": without_qos}))
                for rejected in ("-" + qos, qos + "\nother", qos + "x" * 128):
                    with self.assertRaisesRegex(ValueError, "Invalid Slurm quality of service"):
                        resources({**requested, "qos": rejected}, profile, seconds)
                with self.assertRaises(ValueError):
                    resources({**requested, "qos": qos}, {**profile, "scheduler": "lsf"}, seconds)

    def test_08e02e37_tool_listing_is_immune_to_nested_client_mutation(self):
        class ObservedRoutes(dict):
            observations = 0

            def items(self):
                self.observations += 1
                return super().items()

        routes = ObservedRoutes(mcp.TOOL_ROUTES)
        definitions = getattr(mcp, "_tool_definitions", None)
        if definitions is not None:
            definitions.cache_clear()
            self.addCleanup(definitions.cache_clear)
        with patch.object(mcp, "TOOL_ROUTES", routes):
            original = mcp.tools()
            for seed, index, rng in generated():
                with self.subTest(seed=seed, case=index):
                    changed = mcp.tools()
                    victim = rng.choice(changed)
                    victim["annotations"]["readOnlyHint"] = not victim["annotations"]["readOnlyHint"]
                    victim["inputSchema"]["properties"][f"client-{index}"] = {"type": "boolean"}
                    run = next(item for item in changed if item["name"] == "prepare_cluster_run")
                    run["inputSchema"]["properties"]["spec"]["properties"]["resources"]["required"].append(f"client-{index}")
                    changed.remove(victim)
                    self.assertEqual(mcp.tools(), original)
                    self.assertEqual(routes.observations, 1, "Repeated reads must reuse the constructed schema")

    def test_ea48f2c3_malformed_exit_receipts_wait_for_valid_replacements(self):
        with tempfile.TemporaryDirectory() as root:
            scheduler = scheduler_fixture._Scheduler(root)
            try:
                for seed, index, rng in generated():
                    with self.subTest(seed=seed, case=index):
                        run_id = f"historical-{index}"
                        directory = Path(root) / run_id
                        directory.mkdir()
                        scheduler.store.add_run(scheduler_fixture._running_run(run_id, directory))
                        receipt = directory / "exit.json"
                        invalid = rng.choice([{"exit_code": False}, {"exit_code": "0"}, {"exit_code": 0.0},
                                              {"exit_code": 0, "cancelled": 1}, {"cancelled": False}])
                        original = json.dumps(invalid)
                        receipt.write_text(original, encoding="utf-8")
                        scheduler.tick()
                        observed = scheduler.store.run(run_id)
                        self.assertEqual(observed["status"], "unknown")
                        self.assertIn("Malformed run receipt", observed["receipt_error"])
                        self.assertEqual(receipt.read_text(encoding="utf-8"), original)
                        scheduler.tick()
                        self.assertEqual(scheduler.store.run(run_id), observed)

                        code, cancelled = rng.choice([0, rng.randint(1, 255)]), rng.choice([True, False])
                        receipt.write_text(json.dumps({"exit_code": code, "cancelled": cancelled}), encoding="utf-8")
                        scheduler.tick()
                        observed = scheduler.store.run(run_id)
                        self.assertEqual(observed["status"], "cancelled" if cancelled else "succeeded" if code == 0 else "failed")
                        self.assertIsNone(observed.get("receipt_error"))
                        self.assertIsNone(observed.get("receipt_fingerprint"))
            finally:
                scheduler.close()
