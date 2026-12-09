"""Source-only checks through POSIX worker preview; never confirm or execute MD."""
import copy
import hashlib
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import test_cluster_roadmap as cluster
from studio_worker.infrastructure.remote_resources import validation_resources
from studio_worker.tools.adapters import Adapter
from studio_worker.workspace.roadmap_invocation import verify_native_invocation
from studio_worker.workspace.roadmap_tools import check_md_parameters, md_ports


NVT = 'ensemble nvt_mttk tperiod 100 temp  275\t275'
NPT = 'ensemble npt_mttk temp 275 275 iso 0 0 tperiod 100 pperiod 250'
NVE = 'ensemble nve'


def control(ensemble, potential='nep.txt', tail=''):
    return ('potential ' + potential + '\r\ntime_step 1\r\nvelocity 300 seed 42\r\n' + ensemble +
            '\r\ndump_thermo 1\r\ndump_exyz 1\r\nrun 2\r\n' + tail).encode('utf-8')


@unittest.skipUnless(os.name == 'posix', 'POSIX worker fixture; use WSL on Windows')
class MDControlPreviewTest(unittest.TestCase):
    def test_native_preflight_uses_actual_input_and_never_dispatches(self):
        fixture = cluster.ClusterRoadmapTest()
        with fixture.fixture('slurm') as (root, scheduler), fixture.worker(root, scheduler) as api:
            # All calls to the scheduler/confirmation are unexpected, even for
            # a successful review. The executable is an inert existing fixture.
            with patch.object(scheduler, 'run', side_effect=AssertionError('unexpected scheduler call')) as dispatch:
                executor, request, _, _ = fixture.review_graph(api, root, 'slurm', partial=True, queue_usage='owned')
                plan = copy.deepcopy(request['plan'])
                step = next(node for node in plan['roadmap']['steps'] if node['id'] == 'md')
                step['parameter_field'] = 'call.md'
                path = root / 'run.in'
                with patch.object(executor, 'confirm', side_effect=AssertionError('unexpected confirmation')) as confirm:
                    def preview(text, params, error=None):
                        plan['parameters']['call'] = {'md': params}
                        Path(plan['parameters']['control']).write_bytes(text)
                        if error:
                            with self.assertRaisesRegex(ValueError, error):
                                executor.preview(plan)
                            return
                        evidence = executor.preview(plan)
                        self.assertTrue(evidence['snapshot_sha256'])
                        snapshot = evidence['snapshot']
                        node = next(node for node in snapshot['steps'] if node['id'] == 'md')
                        self.assertEqual(node['parameters'], params)
                        self.assertEqual(snapshot['initial']['control']['sha256'], hashlib.sha256(text).hexdigest())
                        self.assertEqual(snapshot['initial']['control']['path'], plan['parameters']['control'])
                        self.assertIn('potential nep.txt', node['native_controls'])
                        return node

                    cases = [
                        ('standard positional NVT', control('ensemble nvt_ber 275 275 100'), {'temperature_K': 275}, None),
                        ('standard positional NPT', control('ensemble npt_ber 275 275 100 1 2 250'), {'temperature': 275}, None),
                        ('MTTK NVT, reordered keyword', control(NVT), {'temperature_K': 275}, None),
                        ('MTTK NPT', control(NPT), {'temperature_K': 275}, None),
                        ('MTTK NPT, multiple components', control('ensemble npt_mttk x -1 0 yz 2 3 temp 275 275'), {'temperature': 275}, None),
                        ('wrong declared temperature', control(NPT), {'temperature_K': 260}, 'differs from run.in: temperature_K'),
                        ('NVE velocity is not a thermostat', control(NVE), {'temperature_K': 300}, 'differs from run.in: temperature_K'),
                        ('attached marker even without scalar', control(NVE, 'nep.txt#suffix'), {}, 'Attached #'),
                        ('space starts comment', control(NVE, 'nep.txt\t# a comment 正常'), {}, None),
                        ('attached thermostat operand is not a comment', control(NVT + '#suffix'), {'temperature': 275}, 'Attached #'),
                        ('non-finite operand', control(NVT.replace('275\t275', '275 inf')), {'temperature': 275}, 'finite numeric'),
                        ('duplicate target even with equal values', control(NPT + ' temp 275 275'), {'temperature': 275}, 'differs'),
                        ('ramp without a scalar declaration is still native input', control(NPT.replace('275 275', '275 280')), {}, None),
                        ('ramp is not constant', control(NPT.replace('275 275', '275 280')), {'temperature': 275}, 'differs'),
                        ('pressure in NVT', control(NVT + ' x 1 2'), {}, 'thermostat/barostat'),
                        ('unsupported pressure selector', control(NPT.replace('iso', 'tensor')), {}, 'Unrecognized MTTK clause'),
                        ('a hydrostatic flag does not take several pairs', control(NPT.replace('iso 0 0', 'aniso 0 0 1 1 2 2')),
                         {}, 'Unrecognized MTTK clause'),
                        ('unknown ensemble name', control(NVT.replace('nvt_mttk', 'nvt_other')), {}, 'Unregistered ensemble'),
                        ('the MTTK name does not identify another variant', control('ensemble nvt_mttk 275 275 100'),
                         {'temperature': 275}, 'Unrecognized MTTK clause'),
                        ('NPH not added to the native port catalogue', control('ensemble nph_mttk iso 1 2'), {}, 'Unregistered ensemble'),
                        ('multiple ensemble directives in one stage', control(NPT + '\r\n' + NVT), {'temperature': 275}, 'differs'),
                        ('NVE stage cannot be omitted in the comparison', control(NVT, tail=NVE + '\r\nrun 3\r\n'), {'temperature': 275}, 'differs'),
                        ('pressure overwrite does not replace an independent thermostat', control(NPT + ' x 1 2 x 2 3'), {'temperature': 275}, None),
                        ('stage-specific dt and cumulative duration', control(NVT, tail='time_step 0.5\r\n' + NPT + '\r\nrun 4\r\n'),
                         {'temperature_K': 275, 'n_steps': 6, 'duration_ps': .004}, None),
                        ('conditional dt does not change a thermostat or step count', control(NVT, tail='time_step 0.5 0.02\r\nrun 3\r\n'),
                         {'temperature': 275, 'steps': 5}, None),
                        ('conditional dt cannot inherit a previous fixed interval', control(NVT, tail='time_step 0.5 0.02\r\nrun 3\r\n'),
                         {'duration_ps': .005}, 'fixed time_step'),
                    ]
                    for name, text, params, error in cases:
                        with self.subTest(case=name):
                            preview(text, params, error)
                    plan['parameters']['temperature_K'] = 260  # Not this node's source scope.
                    preview(control(NPT), {'temperature_K': 275})
                    del plan['parameters']['temperature_K']

                    # Resource-bound input paths nested under a built-in step's
                    # parameter_field belong to the input port binding, not invocation knobs.
                    md_resource = next(r for r in plan['roadmap']['resources'] if r['id'] == 'control')
                    original_control_field = md_resource['field']
                    try:
                        md_resource['field'] = 'call.md.control'
                        plan['parameters']['call'] = {'md': {'control': str(path), 'temperature_K': 275}}
                        Path(str(path)).write_bytes(control(NPT))
                        evidence = executor.preview(plan)
                        node = next(n for n in evidence['snapshot']['steps'] if n['id'] == 'md')
                        self.assertEqual(node['parameters'], {'temperature_K': 275})
                        preview(control(NPT), {'control': str(path), 'temperature_K': 275, 'stride': 2},
                                'No native MD parameter check registered')
                    finally:
                        md_resource['field'] = original_control_field
                        plan['parameters']['control'] = str(path)

                    density_plan = copy.deepcopy(request['plan'])
                    density_step = copy.deepcopy(next(node for node in density_plan['roadmap']['steps'] if node['id'] == 'analyze'))
                    density_step['parameter_field'] = 'density_analysis'
                    density_step['inputs'] = [{'port': 'trajectory', 'resource': 'xyz'}]
                    xyz_resource = copy.deepcopy(next(r for r in density_plan['roadmap']['resources'] if r['id'] == 'xyz'))
                    xyz_resource['field'] = 'density_analysis.trajectory'
                    xyz_path = root / 'initial.xyz'
                    xyz_path.write_text('1\nLattice="10 0 0 0 10 0 0 0 10" Properties=species:S:1:pos:R:3 Time=0\nO 0 0 0\n', encoding='utf-8')
                    density_plan['parameters']['density_analysis'] = {'trajectory': str(xyz_path)}
                    density_plan['roadmap']['resources'] = [
                        xyz_resource,
                        next(r for r in density_plan['roadmap']['resources'] if r['id'] == 'series'),
                    ]
                    density_plan['roadmap']['inputs'] = ['xyz']
                    density_plan['roadmap']['outputs'] = ['series']
                    density_plan['roadmap']['steps'] = [density_step]
                    density_evidence = executor.preview(density_plan)
                    density_node = next(node for node in density_evidence['snapshot']['steps'] if node['id'] == 'analyze')
                    self.assertEqual(density_node['parameters'], {})
                    density_plan['parameters']['density_analysis']['stride'] = 2
                    with self.assertRaisesRegex(ValueError, 'Unsupported invocation parameters'):
                        executor.preview(density_plan)

                    # Simulate the output of a synchronized draft edit: the
                    # new member path/bytes and scalar are selected together.
                    original = control(NVT, 'nep.txt # copied input')
                    path.write_bytes(original)
                    copy_path = root / 'user workspace' / 'workfile' / 'run.in'
                    plan['parameters']['control'] = str(copy_path)
                    changed = original.replace(b'275\t275', b'278\t278')
                    node = preview(changed, {'temperature_K': 278})
                    self.assertIn('ensemble nvt_mttk tperiod 100 temp 278 278', node['native_controls'])
                    self.assertEqual(path.read_bytes(), original)
                    self.assertEqual(node['inputs']['potential']['name'], 'nep.txt')
                    self.assertEqual(node['target']['resources']['queue_target_id'], 'selected')
                    self.assertIn('gpumd_controls.py', node['version']['components'])
                    verify_native_invocation(node, node['environment'])
                    stale = copy.deepcopy(node)
                    stale['version']['components']['gpumd_controls.py'] = '0' * 64
                    with self.assertRaisesRegex(ValueError, 'confirmed executable or adapter changed'):
                        verify_native_invocation(stale, node['environment'])
                    confirm.assert_not_called()
                dispatch.assert_not_called()
            self.assertEqual(scheduler.submit_requests, 0)
            self.assertFalse(api.store.runs())
            self.assertFalse(api.store.list('cluster-run'))
            self.assertFalse(api.store.list('roadmap-state'))


class MDControlContractTest(unittest.TestCase):
    def test_nph_obeys_existing_overlay_registration_without_claiming_a_thermostat(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'run.in'
            text = control('ensemble nph_mttk x 1 2')
            path.write_bytes(text)
            _, commands = md_ports({'path': str(path), 'sha256': hashlib.sha256(text).hexdigest()},
                                   ['trajectory', 'thermodynamics'], overlay={'schemaVersion': 1, 'engines': {
                                       'gpumd.md': {'gpumd_allowed_ensembles': ['nph_mttk']}}})
        check_md_parameters({'ensemble': 'nph', 'steps': 2}, commands)
        with self.assertRaisesRegex(ValueError, 'differs from run.in: temperature'):
            check_md_parameters({'temperature': 275}, commands)

    def test_standalone_checks_only_declared_controls_in_original_run_input(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'run.in'
            path.write_bytes(control(NPT, 'nep.txt # ok'))
            a = Adapter('gpumd.md')
            parameters = {'pinned_file_unrelated_to_this_check': 1, 'md': {'temperature': 275}, 'steps': 2}
            result = a.input_contract({'parameters': parameters}, path.parent)
            self.assertEqual(result['status'], 'passed')
            self.assertEqual(result['checked_fields'], ['steps', 'temperature'])
            self.assertEqual(a.input_contract({'parameters': {}}, path.parent)['status'], 'not_run')
            with self.assertRaisesRegex(ValueError, 'Declared temperature differs'):
                a.input_contract({'parameters': {**parameters, 'temperature': 260}}, path.parent)
            path.write_bytes(control(NPT, tail=NVE + '\r\nrun 3\r\n'))
            with self.assertRaisesRegex(ValueError, 'Declared temperature differs'):
                a.input_contract({'parameters': {'temperature': 275}}, path.parent)
            path.write_bytes(control(NVE, 'nep.txt#alias'))
            with self.assertRaisesRegex(ValueError, 'Attached #'):
                a.input_contract({'parameters': {}}, path.parent)
            self.assertEqual(Adapter('pydyn.md').input_contract({}, path.parent)['status'], 'not_run')
            path.write_bytes(control(NVE, tail='time_step 0.5\r\nrun 3\r\n'))
            with self.assertRaisesRegex(ValueError, 'differs from run.in: time_step_fs'):
                a.input_contract({'parameters': {'time_step_fs': .5}}, path.parent)

    def test_remote_validator_ships_its_control_reader(self):
        self.assertIn('tools/gpumd_controls.py', {name for name, _ in validation_resources()})
