"""Verify real density artifact receipts and finite time facts."""

import copy
import hashlib
import itertools
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from studio_worker.infrastructure.store import Store
from studio_worker.tools import trajectory_density as density
from studio_worker.tools.adapters import run_process_env
from studio_worker.tools.package_contract import encoded
from studio_worker.workspace.roadmap_execution import RoadmapExecutions, binding
from studio_worker.workspace.roadmap_outputs import FORMATS, collect_outputs
from studio_worker.workspace.roadmap_tools import accept_goal


def frame(time_fs, x):
    return (f'1\nTime={time_fs} Lattice="2 0 0 0 2 0 0 0 2" pbc="T T T" '
            f'Properties=species:S:1:pos:R:3\nSi {x} 0 0\n')


class SpecScientificHandoff(unittest.TestCase):
    def test_consumer_requires_an_exact_original_producer_port_run_path_and_content(self):
        scenarios = (
            ('original', None),
            ('older record with complete artifact identity', None),
            ('changed producer run', 'Cross-run or cross-port'),
            ('changed observed port identity', 'recorded port observation'),
            ('wrong recorded tool version', 'does not match the frozen node'),
            ('wrong launch receipt', 'Successful exit receipt'),
            ('wrong producer collection path with identical bytes', 'differs from its original run'),
            ('changed file bytes at same path and size', 'Bound input changed'),
        )
        for name, reason in scenarios:
            with self.subTest(name=name), tempfile.TemporaryDirectory(prefix='aimlab-spec-lineage-') as temporary:
                root = Path(temporary).resolve()
                store = Store(root)
                try:
                    service = SimpleNamespace(root=root, store=store)
                    directory = root / 'roadmap-executions' / 'frozen' / 'steps' / 'producer' / 'run'
                    results = directory / 'results'
                    results.mkdir(parents=True)
                    artifact_file = results / 'trajectory.xyz'
                    artifact_file.write_bytes(b'original bytes')
                    version = {'version': 'frozen-tool', 'executable_sha256': 'a' * 64}
                    environment = {'variables': {}}
                    output = {'resource': 'trajectory', 'name': 'trajectory.xyz'}
                    producer = {'id': 'producer', 'outputs': {'trajectory': output}, 'target': {},
                                'version': version, 'environment': environment, 'argv': ['fixture']}
                    downstream = {'id': 'analysis', 'tool': 'trajectory.density', 'inputs': {
                        'trajectory': {**output, 'producer': {'step_id': 'producer', 'port': 'trajectory'}},
                    }}
                    state = {'id': 'frozen', 'task_id': 'task', 'snapshot_sha256': 'frozen-snapshot'}
                    original = {'id': 'run', 'project_id': 'project', 'status': 'succeeded',
                        'idempotency_key': 'unique', 'request_hash': 'reviewed',
                        'engine': 'gpumd.md', 'gpu': 0, 'environment_snapshot': environment,
                        'command': producer['argv'], 'directory': str(directory),
                        'studio_workflow_binding': binding(state, producer), 'snapshots': [],
                        'executable_snapshot': {'sha256': version['executable_sha256']},
                        'launch_claim': {'token': 'claim'}, 'exit': {'exit_code': 0, 'launch_claim': 'claim'}}
                    producer['process_environment'] = run_process_env(original)
                    artifact = {**output, 'path': str(artifact_file), 'size': artifact_file.stat().st_size,
                        'sha256': hashlib.sha256(artifact_file.read_bytes()).hexdigest(),
                        'producer': {'step_id': 'producer', 'port': 'trajectory', 'run_id': original['id']}}
                    node = {'status': 'passed', 'run_id': original['id'], 'request_hash': 'reviewed', 'inputs': {},
                            'outputs': {'trajectory': {**artifact, 'status': 'observed'}}}
                    state.update(nodes={'producer': node}, artifacts={'trajectory': artifact})
                    if name == 'older record with complete artifact identity':
                        del node['outputs']
                    elif name == 'changed producer run':
                        artifact['producer'] = {**artifact['producer'], 'run_id': 'foreign'}
                    elif name == 'changed observed port identity':
                        node['outputs']['trajectory']['sha256'] = 'changed'
                    elif name == 'wrong recorded tool version':
                        original['studio_workflow_binding']['tool_version'] = 'other'
                    elif name == 'wrong launch receipt':
                        original['exit']['launch_claim'] = 'other'
                    elif name == 'wrong producer collection path with identical bytes':
                        wrong = results / 'other.xyz'
                        wrong.write_bytes(artifact_file.read_bytes())
                        artifact['path'] = node['outputs']['trajectory']['path'] = str(wrong)
                    elif name == 'changed file bytes at same path and size':
                        artifact_file.write_bytes(b'changed  bytes')
                    store.add_run(original)
                    selected = RoadmapExecutions(service)
                    if reason:
                        with self.assertRaisesRegex(ValueError, reason):
                            selected._build(state, {'steps': [producer]}, downstream)
                    else:
                        self.assertEqual(selected._build(state, {'steps': [producer]}, downstream)['trajectory'], artifact)
                finally:
                    store.db.close()

    def test_finite_frame_endpoints_never_publish_an_infinite_interval(self):
        endpoints = (-sys.float_info.max, -1e308, -1.0, 0.0, 1.0, 1e308, sys.float_info.max)
        count = 0
        with tempfile.TemporaryDirectory(prefix='aimlab-spec-time-') as temporary:
            root = Path(temporary).resolve()
            (root / 'times').write_bytes(b'frame times fixture')
            node = {'id': 'collect', 'tool': 'fixture.times', 'outputs': {
                'times': {'resource': 'times', 'name': 'times', 'format': 'fixture.times'},
            }}
            run = {'id': 'fixture-run', 'status': 'succeeded'}
            for first, last in itertools.combinations(endpoints, 2):
                facts = {'samples': 0}
                density.time_sample(facts, first)
                density.time_sample(facts, last)
                observed = {'size': 19, 'sha256': 'f' * 64, 'facts': facts}
                state = {'artifacts': {}}
                with patch.dict(FORMATS, {'fixture.times': lambda _: observed}):
                    collect_outputs(state, node, {}, run, root)
                facts = state['artifacts']['times']['facts']
                self.assertEqual((facts['first_time_fs'], facts['last_time_fs'], facts['samples']), (first, last, 2))
                computed = last - first
                if math.isfinite(computed):
                    self.assertEqual(facts.get('interval_fs'), computed)
                else:
                    self.assertNotIn('interval_fs', facts, (first, last))
                self.assertIsInstance(json.loads(encoded(facts)), dict)
                count += 1
        self.assertEqual(count, 21)

    @unittest.skipUnless(os.name == 'posix', 'The actual artifact adapter requires POSIX file-open flags')
    def test_real_density_output_confirms_all_inputs_only_with_a_matching_receipt(self):
        with tempfile.TemporaryDirectory(prefix='aimlab-spec-scientific-') as temporary:
            root = Path(temporary)
            content = (frame(-1e308, 0) + frame(1e308, 1)).encode()
            (root / 'trajectory.xyz').write_bytes(content)
            subprocess.run([sys.executable, '-I', '-B', str(Path(density.__file__).resolve())],
                           cwd=root, capture_output=True, check=True, timeout=10)
            receipt = root / 'consumption.json'
            original = json.loads(receipt.read_text(encoding='utf-8'))
            sha256 = hashlib.sha256(content).hexdigest()
            node = {'id': 'analysis', 'tool': 'trajectory.density', 'outputs': {
                'density': {'resource': 'profile', 'name': 'density.csv', 'format': 'density.csv'},
            }}
            run = {'id': 'real-adapter-fixture', 'engine': node['tool'], 'status': 'succeeded'}
            inputs = {'trajectory': {'resource': 'trajectory', 'size': len(content), 'sha256': sha256,
                                     'producer': {'step_id': 'original', 'port': 'trajectory', 'run_id': 'original-run'}}}
            changes = {'sha256': '0' * 64, 'bytes_read': len(content) + 1,
                       'samples': 3, 'port': 'another-input', 'schema_version': 2}
            for mask in range(2 ** len(changes)):
                simulated = {**original, **{key: value for i, (key, value) in enumerate(changes.items()) if (mask >> i) & 1}}
                receipt.write_text(json.dumps(simulated), encoding='utf-8')
                state, active = {'artifacts': {}}, {'inputs': copy.deepcopy(inputs)}
                collect_outputs(state, node, active, run, root)
                if mask:
                    self.assertEqual(active['status'], 'failed', mask)
                    self.assertEqual(active['consumption']['status'], 'failed', mask)
                    self.assertNotIn('profile', state['artifacts'], mask)
                    continue
                self.assertEqual(active['status'], 'passed')
                self.assertEqual(active['consumed'], [{'port': 'trajectory', 'resource': 'trajectory',
                    'producer': inputs['trajectory']['producer'], 'sha256': sha256,
                    'bytes_read': len(content), 'samples': 2}])
                artifact = state['artifacts']['profile']
                self.assertEqual(artifact['producer'], {'step_id': 'analysis', 'port': 'density', 'run_id': run['id']})
                self.assertEqual(artifact['sha256'], hashlib.sha256((root / 'density.csv').read_bytes()).hexdigest())
                expected = {'id': 'profile', 'label': 'Density', 'requirements': ['2 frames', 'Finite interval'],
                            'checks': [{'requirement': '2 frames', 'fact': 'samples', 'op': 'eq', 'value': 2},
                                       {'requirement': 'Finite interval', 'fact': 'interval_fs', 'op': 'ge', 'value': 1}]}
                goal = accept_goal(expected, artifact)
                self.assertEqual([row['status'] for row in goal['checks']], ['passed', 'failed'])
                self.assertIsInstance(json.loads(encoded(goal)), dict)
                self.assertNotIn('interval_fs', artifact['facts'])


if __name__ == '__main__':
    unittest.main()
