"""Task protocol and real direct-worker preview coverage, without engine processes."""
import copy
import json
from pathlib import Path
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from studio_worker.compute.service import Service
from studio_worker.infrastructure.store import Store
from studio_worker.tools.package_contract import encoded, sha
from studio_worker.transport.mcp import mcp_tool_call, tools
from studio_worker.transport.roadmap import RoadmapError
from studio_worker.transport.routes import dispatch
from studio_worker.transport.task_schema import validate_task


def native_target(**overrides):
    return {'kind': 'native', 'label': 'Steps', 'step_id': 'ice-1', 'port': 'control',
            'row_id': 'run-steps', 'stage': 1, **overrides}


def draft():
    ids = ('ice-1', 'water-1', 'ice-2', 'water-2')
    controls = [{'id': phase + '-control', 'label': 'run.in', 'field': 'control.' + phase}
                for phase in ('ice', 'water')]
    steps = []
    for step_id in ids:
        phase = step_id.split('-')[0]
        step = {'id': step_id, 'tool': 'gpumd.md', 'label': step_id,
                'parameter_field': 'sweep.' + step_id,
                'inputs': [{'port': 'control', 'resource': phase + '-control'}],
                'outputs': [{'port': 'thermodynamics', 'resource': step_id + '-thermo'}]}
        if step_id.endswith('-2'):
            step['depends_on'] = [phase + '-1']
        steps.append(step)
    return {'task_id': 'draft', 'name': 'Ice–water temperature sweep', 'steps': [], 'missing_fields': [],
            'parameters': {'control': {'ice': '/fixture/ice/run.in', 'water': '/fixture/water/run.in'}},
            'roadmap': {'schema_version': 1, 'resources': controls + [{'id': key + '-thermo', 'label': key} for key in ids],
                        'inputs': [item['id'] for item in controls], 'steps': steps,
                        'outputs': [key + '-thermo' for key in ids],
                        'display_groups': [
                            {'id': 'ice', 'label': 'Ice branch', 'members': ['ice-1', 'ice-2'], 'primary': [
                                {'kind': 'field', 'label': 'Temperature', 'step_id': 'ice-1', 'field': 'sweep.ice-1.temperature'},
                                {'kind': 'resource', 'label': 'Control file', 'step_id': 'ice-2', 'resource_id': 'ice-control'},
                                {'kind': 'note', 'label': 'Starting phase', 'text': 'Ice initial structure'},
                            ]},
                            {'id': 'water', 'label': 'Liquid branch', 'members': ['water-1', 'water-2']},
                        ]}}


class RoadmapDisplayGroups(unittest.TestCase):
    def test_present_task_preserves_real_steps_ports_and_groups_without_running(self):
        saved = []

        def save(item):
            saved.append(item)
            return item

        service = SimpleNamespace(store=SimpleNamespace(put_task_parameters=save))
        value = draft()
        prior = copy.deepcopy(value)
        receipt = dispatch(service, 'POST', '/api/tasks/present', value)
        self.assertEqual(value, prior)
        self.assertEqual(receipt['status'], 'draft')
        self.assertEqual(receipt['roadmap'], prior['roadmap'])
        self.assertEqual([step['id'] for step in receipt['roadmap']['steps']], ['ice-1', 'water-1', 'ice-2', 'water-2'])
        self.assertNotIn('tool_group', receipt['roadmap'])
        self.assertEqual(len(saved), 1)
        with self.assertRaisesRegex(PermissionError, 'Desktop workflow confirmation channel required'):
            dispatch(service, 'POST', '/api/workflow/roadmap/confirm', {'plan': {'roadmap': receipt['roadmap']}})

    def test_reject_malformed_groups_before_any_draft_write(self):
        service = SimpleNamespace(store=SimpleNamespace(put_task_parameters=lambda *_: self.fail('invalid draft write')))
        changes = {
            'duplicate group': lambda graph, group: graph['display_groups'].append(copy.deepcopy(group)),
            'invalid id': lambda graph, group: group.update(id='ice/other'),
            'duplicate member': lambda graph, group: group['members'].append('ice-1'),
            'tool id as member': lambda graph, group: group['members'].append('gpumd.md'),
            'unknown member': lambda graph, group: group['members'].append('warmup'),
            'no members': lambda graph, group: group.update(members=[]),
            'outside group': lambda graph, group: group['primary'][0].update(step_id='water-1'),
            'unsafe path': lambda graph, group: group['primary'][0].update(field='sweep.__proto__.temperature'),
            'unknown kind': lambda graph, group: group['primary'][0].update(kind='output'),
            'missing field': lambda graph, group: group['primary'][0].pop('field'),
            'wrong resource': lambda graph, group: group['primary'][1].update(resource_id='water-control'),
            'resource with write path': lambda graph, group: group['primary'][1].update(field='control.ice'),
            'native at output port': lambda graph, group: group['primary'].append(native_target(port='thermodynamics')),
            'native referring to another member': lambda graph, group: group['primary'].append(native_target(step_id='water-1')),
            'native with path hint': lambda graph, group: group['primary'].append(native_target(path='/other/run.in')),
            'native without real stage': lambda graph, group: group['primary'].append(native_target(stage=0)),
            'native targeting an upstream artifact': lambda graph, group: (
                graph['steps'][0]['inputs'].append({'port': 'upstream', 'resource': 'water-1-thermo'}),
                group['primary'].append(native_target(port='upstream'))),
        }
        for name, change in changes.items():
            with self.subTest(name=name), self.assertRaises(RoadmapError):
                value = draft()
                graph = value['roadmap']
                change(graph, graph['display_groups'][0])
                dispatch(service, 'POST', '/api/tasks/present', value)

    def test_legacy_drafts_and_explicit_empty_groups_are_valid(self):
        value = draft()
        value['roadmap'].pop('display_groups')
        validate_task(value)
        value['roadmap']['display_groups'] = []
        validate_task(value)


class WorkerTaskProtocol(unittest.TestCase):
    def test_http_and_mcp_keep_shared_form_and_raw_optional_groups_in_the_same_draft(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        store = Store(Path(directory.name))
        self.addCleanup(store.db.close)
        service = SimpleNamespace(store=store)
        value = draft()
        value['steps'] = [{'id': 'ice-1', 'title': 'Ice point', 'fields': [
            {'key': 'sweep.ice-1.mode', 'label': 'Mode', 'type': 'select', 'required': True,
             'options': ['initial', 'continued']}
        ]}]
        value['parameters']['sweep'] = {'ice-1': {'mode': 'initial'}}
        value['roadmap']['display_groups'][0]['primary'].append(native_target())
        original = copy.deepcopy(value)
        fields = next(entry for entry in tools() if entry['name'] == 'present_task')['inputSchema']['properties']
        primary = fields['roadmap']['properties']['display_groups']['items']['properties']['primary']['items']
        self.assertIn('native', primary['properties']['kind']['enum'])
        for key in ('steps', 'parameters', 'missing_fields', 'roadmap'):
            self.assertIn(key, fields)

        first = dispatch(service, 'POST', '/api/tasks/present', value)
        self.assertEqual(value, original)
        for key in ('steps', 'parameters', 'missing_fields', 'roadmap'):
            self.assertEqual(first[key], original[key])

        def present(arguments):
            reply = mcp_tool_call(service, {'name': 'present_task', 'arguments': arguments}, dispatch=dispatch)
            self.assertFalse(reply['isError'], reply)
            return json.loads(reply['content'][0]['text'])

        value['roadmap']['display_groups'][0]['label'] = 'Renamed ice branch'
        updated = present(value)
        self.assertEqual(updated['id'], first['id'])
        self.assertEqual(updated['roadmap'], value['roadmap'])
        form = {key: item for key, item in copy.deepcopy(value).items() if key != 'roadmap'}
        form['parameters']['sweep']['ice-1']['mode'] = 'continued'
        receipt = present(form)
        self.assertNotIn('roadmap', receipt)  # Existing form-only worker receipt shape.
        saved = store.get('task-parameters', value['task_id'])
        self.assertEqual(saved['roadmap'], value['roadmap'])
        self.assertEqual(saved['parameters'], form['parameters'])
        value['roadmap']['display_groups'] = []
        self.assertEqual(present(value)['roadmap']['display_groups'], [])
        self.assertEqual(store.get('task-parameters', value['task_id'])['roadmap']['display_groups'], [])
        self.assertEqual(store.runs(), [])
        self.assertEqual(store.list('roadmap-state'), [])


class DirectWorkerPreview(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.source = self.root / 'input.xyz'
        self.source.write_text('1\nTime=1 Lattice="2 0 0 0 2 0 0 0 2" pbc="T T T" Properties=species:S:1:pos:R:3\nSi 1 0 0\n')
        self.service = Service(self.root / 'worker', schedule=False, recover_validations=False)
        self.addCleanup(self.service.store.db.close)
        self.addCleanup(self.service.close)
        self.service.register_environment({'id': 'cpu', 'name': 'CPU', 'executables': {'python': sys.executable}})
        self.service.register_project({'id': 'preview', 'name': 'Preview fixture', 'policy': {
            'input_roots': [str(self.root)], 'environments': ['cpu'], 'engines': ['trajectory.density'],
            'gpus': [0], 'max_seconds': 30,
        }})
        self.plan = {'task_id': 'density', 'name': 'Density', 'original_request': 'Analyze the supplied trajectory',
                     'revision': {'parameters': 1}, 'parameters': {'file': str(self.source)},
                     'target': {'project_id': 'preview', 'environment_id': 'cpu', 'gpu': 0, 'max_seconds': 20},
                     'roadmap': {'schema_version': 1, 'inputs': ['trajectory'], 'outputs': ['profile'], 'resources': [
                         {'id': 'trajectory', 'label': 'Trajectory', 'field': 'file', 'basis': 'user'},
                         {'id': 'profile', 'label': 'Density profile', 'basis': 'user', 'requirements': ['one frame'],
                          'checks': [{'requirement': 'one frame', 'fact': 'samples', 'op': 'eq', 'value': 1}]},
                     ], 'steps': [{'id': 'analyze', 'tool': 'trajectory.density', 'label': 'Density',
                                   'inputs': [{'port': 'trajectory', 'resource': 'trajectory'}],
                                   'outputs': [{'port': 'density', 'resource': 'profile'}]}]}}
        # Real dispatch -> RoadmapExecutions -> compiler, adapter and SQLite.
        # No scheduler, subprocess or worker run should be needed for any case.
        launch = patch('subprocess.Popen', side_effect=AssertionError('Preview must not execute a subprocess'))
        launch.start()
        self.addCleanup(launch.stop)
        for action in ('prepare', 'validate', 'submit'):
            blocked = patch.object(self.service, action, side_effect=AssertionError('No dispatch: ' + action))
            blocked.start()
            self.addCleanup(blocked.stop)

    def preview(self, plan):
        return dispatch(self.service, 'POST', '/api/workflow/roadmap/preview', plan, admin=False)

    def grouped(self):
        value = copy.deepcopy(self.plan)
        value['roadmap']['display_groups'] = [{'id': 'density-analysis', 'label': 'Analysis', 'members': ['analyze'],
            'primary': [{'kind': 'note', 'label': 'Scope', 'text': 'One trajectory'},
                        {'kind': 'resource', 'label': 'Goal', 'step_id': 'analyze', 'resource_id': 'profile'},
                        # Structurally valid locator, intentionally not an adapter row.
                        native_target(step_id='analyze', port='trajectory', row_id='input-row')]}]
        return value

    def assert_no_execution_records(self):
        store = self.service.store
        self.assertEqual(store.runs(), [])
        self.assertEqual(store.list('roadmap-state'), [])
        self.assertEqual(store.list('roadmap-snapshot'), [])
        self.assertFalse((self.service.root / 'roadmap-executions').exists())

    def test_real_direct_preview_freezes_the_same_graph_but_still_validates_authored_summary(self):
        first = self.grouped()
        second = copy.deepcopy(first)
        second['roadmap']['display_groups'][0]['label'] = 'Regrouped analysis'
        second['roadmap']['display_groups'][0]['primary'].reverse()
        original = copy.deepcopy(second)
        before, after = self.preview(first), self.preview(second)
        self.assertEqual(before, self.preview(self.plan))
        self.assertEqual(before, after)
        via_mcp = mcp_tool_call(self.service, {'name': 'preview_roadmap', 'arguments': second}, dispatch=dispatch)
        self.assertFalse(via_mcp['isError'], via_mcp)
        self.assertEqual(json.loads(via_mcp['content'][0]['text']), before)
        self.assertEqual(after['snapshot_sha256'], sha(encoded(after['snapshot'])))
        self.assertEqual(after['snapshot']['roadmap'], self.plan['roadmap'])
        self.assertEqual(after['snapshot']['task_parameters'], self.plan['parameters'])
        self.assertEqual(after['snapshot']['initial']['trajectory']['path'], str(self.source.resolve()))
        node = after['snapshot']['steps'][0]
        self.assertEqual(node['inputs']['trajectory']['resource'], 'trajectory')
        self.assertEqual(node['target'], self.plan['target'])
        self.assertEqual(node['environment']['id'], 'cpu')
        self.assertRegex(node['version']['executable_sha256'], r'^[a-f0-9]{64}$')
        self.assertEqual(second, original)
        malformed = copy.deepcopy(second)
        malformed['roadmap']['display_groups'][0]['members'] = ['not-a-member']
        with self.assertRaisesRegex(ValueError, 'display group member'):
            self.preview(malformed)
        with self.assertRaisesRegex(PermissionError, 'Desktop workflow confirmation channel required'):
            dispatch(self.service, 'POST', '/api/workflow/roadmap/confirm',
                     {'plan': second, 'snapshot_sha256': before['snapshot_sha256']}, admin=False)
        self.assert_no_execution_records()

    def test_real_preview_identity_binds_source_node_revision_and_target(self):
        digest = self.preview(self.grouped())['snapshot_sha256']
        for change in (
            lambda item: item['roadmap']['resources'][1]['checks'][0].update(value=2),
            lambda item: item['roadmap']['steps'][0].update(label='Read converted density'),
            lambda item: item['target'].update(max_seconds=21),
            lambda item: item['revision'].update(parameters=2),
            lambda item: item['parameters'].update(analysis_note='retain task parameters'),
            lambda item: item.update(task_id='another-draft'),
        ):
            edited = self.grouped()
            change(edited)
            self.assertNotEqual(self.preview(edited)['snapshot_sha256'], digest)
        edited['target']['max_seconds'] = 31
        with self.assertRaisesRegex(PermissionError, 'Duration exceeds project authorization'):
            self.preview(edited)
        self.source.write_bytes(self.source.read_bytes().replace(b'Si 1 0 0', b'Si 0 1 0'))
        self.assertNotEqual(self.preview(self.plan)['snapshot_sha256'], digest)
        # A stale scientific digest is rejected even on the Desktop-only channel.
        with self.assertRaisesRegex(ValueError, 'changed; review again'):
            dispatch(self.service, 'POST', '/api/workflow/roadmap/confirm',
                     {'plan': self.grouped(), 'snapshot_sha256': digest}, admin=True)
        self.assert_no_execution_records()

    @unittest.skipUnless(sys.platform.startswith('linux'), 'Worker native freeze uses Linux no-follow file descriptors')
    def test_real_confirm_accepts_a_review_across_display_only_versions_without_pumping(self):
        digest = self.preview(self.grouped())['snapshot_sha256']
        modified = self.grouped()
        modified['roadmap']['display_groups'] = []
        self.assertEqual(self.preview(modified)['snapshot_sha256'], digest)
        self.assert_no_execution_records()
        state = dispatch(self.service, 'POST', '/api/workflow/roadmap/confirm',
                         {'plan': modified, 'snapshot_sha256': digest}, admin=True)
        self.assertEqual(state['snapshot_sha256'], digest)
        self.assertEqual(state['nodes'], {'analyze': {'status': 'pending'}})
        stored = self.service.store.get('roadmap-snapshot', state['id'])['snapshot']
        self.assertEqual(stored['roadmap'], self.plan['roadmap'])
        self.assertEqual(sha(encoded(stored)), digest)
        self.assertEqual(self.service.store.runs(), [])


if __name__ == '__main__':
    unittest.main()
