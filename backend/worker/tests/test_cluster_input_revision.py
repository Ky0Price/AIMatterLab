"""Real SQLite and immutable bytes with no transport or scientific executable."""
import hashlib
import io
from pathlib import Path
import sys
import tarfile
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from studio_worker.service import Service
from studio_worker.compute.cluster import Clusters
from studio_worker.compute import cluster_input_revision as native
from studio_worker.tools.adapters import Adapter
from studio_worker.transport.routes import dispatch


class ClusterInputRevision(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name).resolve()
        self.inputs = root / 'inputs'
        self.inputs.mkdir()
        self.service = Service(root / 'worker', schedule=False)
        self.addCleanup(self.service.store.db.close)
        self.addCleanup(self.service.close)
        self.transport = []

        def forbidden(*args, **kwargs):
            self.transport.append(args)
            raise AssertionError('No SSH or scheduler allowed in this test')

        self.clusters = self.service.clusters = Clusters(self.service, transport=forbidden)
        self.profile = self.register_profile(pinned=True)
        self.legacy_profile = self.register_profile()
        self.project = self.service.register_project({'name':'fixture', 'policy':{'input_roots':[str(self.inputs)], 'clusters':[self.profile, self.legacy_profile]}})

    def register_profile(self, *, pinned=False, md_pin=native.PIN, package='gpu-sampling'):
        executables = {'python':'/usr/bin/python3', 'gpumd':'/fixture/not-executed', 'nep':'/fixture/not-executed'}
        environment = {'executables':executables}
        if pinned:
            environment['native_input_parsers'] = {
                'gpumd':{'package':package, 'revision':md_pin, 'executable':executables['gpumd']},
                'nep':{'package':'gpu-sampling', 'revision':'ecde6b56aca6363635131fd9c226de17e9a5df55',
                       'executable':executables['nep'], 'parser_sha256':native.NEP_DETAIL_PARSER}}
        return self.clusters.register({'name':'fixture', 'scheduler':'slurm', 'target':'fixture@example.test',
            'ssh_client':'/usr/bin/ssh', 'remote_root':'/fixture/private-runs', 'queue':'owned', 'environment':environment})['id']

    def prepare(self, key, engine='gpumd.md', *, native=None, parameters=None, profile=None):
        folder = self.inputs / key
        folder.mkdir()
        source, attachments = ('run.in', ['model.xyz']) if engine == 'gpumd.md' else ('nep.in', ['train.xyz', 'test.xyz'])
        native = native or b'time_step 1\r\nensemble nvt_ber 270 270 100 # kept\r\nrun 10 # kept\r\n'
        for name in [source, *attachments]:
            (folder / name).write_bytes(native if name == source else b'fixture, not used by an engine\n')
        return self.request('prepare', spec={'name':key, 'engine':engine, 'cluster_id':profile or self.profile, 'project_id':self.project['id'],
            'idempotency_key':key, 'inputs':{name:str(folder / name) for name in [source, *attachments]},
            'resources':{'cpus':1, 'gpus':0, 'memory_mb':1024}, 'parameters':parameters or {}, 'max_seconds':60})

    def request(self, operation, admin=True, **data):
        return dispatch(self.service, 'POST', '/api/cluster/' + operation, data, admin)

    def snapshot(self, run, name='run.in'):
        return Path(run['directory']) / 'simulation' / name

    def revision(self, parent, key='native-revision', *, name='run.in', line=3, command='run', operands=None, value='14', changes=None, schema=None):
        asset = next(item for item in parent['snapshots'] if item['name'] == name)
        return {'run_id':parent['id'], 'expected_revision':parent['action_revision'], 'changes':{'idempotency_key':key,
            'input_patch':{'name':name, 'line':line, 'command':command, 'sha256':asset['sha256'],
                           'operands':[{'index':1, 'old':'10'}] if operands is None else operands, 'value':value,
                           **({'schema':schema} if schema is not None else {})}, **(changes or {})}}

    def test_native_steps_are_archived_from_new_private_bytes_only_and_retry_once(self):
        parent = self.prepare('parent', parameters={'steps':10, 'md':{'n_steps':'10'}})
        sibling = self.prepare('sibling', native=b'time_step 1\nrun 31\n')
        sibling_hash = hashlib.sha256(self.snapshot(sibling).read_bytes()).hexdigest()
        old = self.request('input', run_id=parent['id'], name='run.in')
        self.assertNotIn('revision_edit_schema', self.request('input', admin=False, run_id=parent['id'], name='run.in'))
        self.assertEqual((old['run_id'], old['name'], old['editable'], old['revision_edit_schema']), (parent['id'], 'run.in', False, 2))
        self.assertEqual(old['revision_source_pin'], native.PIN)
        req = self.revision(parent, changes={'parameters':{'steps':14,'md':{'n_steps':'14'}}})
        with self.assertRaises(PermissionError):
            self.request('revise', admin=False, **req)
        child = self.request('revise', **req)
        self.assertEqual(self.request('revise', **req)['id'], child['id'])
        advanced_request = {**req, 'expected_revision':req['expected_revision']+1}
        with self.assertRaises(ValueError):
            self.request('revise', **advanced_request)
        self.assertEqual(len(self.service.store.list('cluster-run')), 3)
        self.assertEqual(child['revision_of'], parent['id'])
        self.assertNotEqual(child['directory'], parent['directory'])
        self.assertEqual(child['local_inputs'], parent['local_inputs'])
        self.assertEqual(self.clusters.raw(parent['id'])['parameters']['steps'], 10)
        self.assertEqual(Path(parent['local_inputs']['run.in']).read_bytes(), old['text'].encode())
        fresh = self.request('input', run_id=child['id'], name='run.in')
        expected = old['text'].replace('run 10', 'run 14').encode()
        self.assertEqual(fresh['text'].encode(), expected)
        self.assertEqual(fresh['sha256'], hashlib.sha256(expected).hexdigest())
        actual = next(a for a in child['snapshots'] if a['name'] == 'run.in')
        self.assertEqual(actual['native_revision']['parent_sha256'], old['sha256'])
        self.assertNotEqual(actual['source'], parent['local_inputs']['run.in'])
        self.assertEqual(self.snapshot(parent).read_bytes(), old['text'].encode())
        self.assertEqual(hashlib.sha256(self.snapshot(sibling).read_bytes()).hexdigest(), sibling_hash)
        self.assertEqual(Adapter('gpumd.md').input_contract(child, self.snapshot(child).parent)['checked_fields'], ['steps', 'n_steps'])
        with tarfile.open(fileobj=io.BytesIO(self.clusters.archive(self.clusters.raw(child['id']))), mode='r:gz') as archive:
            self.assertEqual(archive.extractfile('simulation/run.in').read(), expected)
        self.assertEqual(child['scientific_validation']['status'], 'not_run')
        self.assertFalse(child.get('submit_attempted'))
        self.assertIsNone(child['job_id'])
        self.assertEqual(self.transport, [])
        different = {**req, 'changes':{**req['changes'], 'input_patch':{**req['changes']['input_patch'], 'value':'15'}}}
        with self.assertRaises(ValueError):
            self.request('revise', **different)
        with self.assertRaises(ValueError):
            self.request('revise', **{**req, 'run_id':sibling['id']})
        with self.assertRaises(ValueError):
            self.request('revise', **self.revision(parent, key='late'))
        Path(parent['local_inputs']['run.in']).write_bytes(b'changed shared original')
        with self.assertRaises(ValueError):
            self.request('revise', **req)
        self.request('input', run_id=child['id'], name='run.in')  # Historical observation is still allowed.
        changed = {**self.project, 'policy':{**self.project['policy'], 'clusters':[]}}
        self.service.store.put('project', changed)
        for operation, data in [('revise', req), ('input', {'run_id':child['id'], 'name':'run.in'})]:
            with self.assertRaises(PermissionError):
                self.request(operation, **data)
        self.assertEqual(self.transport, [])

    def test_native_fixed_dt_and_constant_thermostat_or_conflicting_ramp(self):
        for key, line, command, old, new, params, revised in (
                ('fixed', 1, 'time_step', [{'index':1,'old':'1'}], '1.5', {'md':{'time_step_fs':1}}, {'md':{'time_step_fs':1.5}}),
                ('constant', 2, 'ensemble', [{'index':2,'old':'270'}, {'index':3,'old':'270'}], '285',
                 {'temperature':270,'md':{'temperature':'270'}}, {'temperature':285,'md':{'temperature':'285'}})):
            with self.subTest(key=key):
                run = self.prepare(key, parameters=params)
                req = self.revision(run, key='edit-'+key, schema=2, line=line, command=command, operands=old, value=new, changes={'parameters':revised})
                child = self.request('revise', **req)
                text = self.request('input', run_id=child['id'], name='run.in')['text']
                self.assertIn('time_step 1.5\r\n' if key == 'fixed' else 'ensemble nvt_ber 285 285 100 # kept\r\n', text)
                self.assertEqual(child['parameters'], revised)
                self.assertEqual(Adapter('gpumd.md').input_contract(child, self.snapshot(child).parent)['status'], 'passed')
                self.assertIn(b'ensemble nvt_ber 270 270 100', self.snapshot(run).read_bytes())
        bad = self.prepare('ramp', native=b'time_step 1\nensemble nvt_ber 270 300 100\nrun 10\n', parameters={'temperature':270})
        with self.assertRaisesRegex(ValueError, 'nonconstant'):
            self.request('revise', **self.revision(bad, command='ensemble', line=2, operands=[{'index':2,'old':'270'}, {'index':3,'old':'300'}], value='285', changes={'parameters':{'temperature':285}}))
        self.assertNotIn('superseded_by', self.clusters.raw(bad['id']))
        self.assertEqual(self.transport, [])

    def test_steps_total_updates_only_the_chosen_stage(self):
        parent = self.prepare('multi', native=b'time_step 1\nrun 6\nrun 10 # last\n', parameters={'steps':16})
        data = self.revision(parent, changes={'parameters':{'steps':20}})
        child = self.request('revise', **data)
        self.assertEqual(self.snapshot(child).read_bytes(), b'time_step 1\nrun 6\nrun 14 # last\n')
        self.assertEqual(child['parameters'], {'steps':20})
        self.assertEqual(self.snapshot(parent).read_bytes(), b'time_step 1\nrun 6\nrun 10 # last\n')
        self.assertEqual(self.transport, [])

    def test_nep_bom_crlf_and_out_of_scope_patch(self):
        parent = self.prepare('nep', 'nep.train', native=b'\xef\xbb\xbftype 2 1 8 # fixture\r\ncutoff 5 4\r\n')
        original = self.snapshot(parent, 'nep.in').read_bytes()
        req = self.revision(parent, name='nep.in', line=2, command='cutoff', operands=[{'index':2,'old':'4'}], value='4.5')
        for delta in ({'name':'../nep.in'}, {'sha256':'0'*64}, {'line':1}, {'operands':[{'index':2,'old':'5'}]}, {'value':'4\nrun 7'}):
            with self.subTest(delta=delta), self.assertRaises(ValueError):
                self.request('revise', **{**req,'changes':{**req['changes'],'input_patch':{**req['changes']['input_patch'],**delta}}})
        for delta in ({'inputs':{**parent['local_inputs'],'nep.in':'/fake/source/nep.in'}}, {'directory_name':'caller-output'}):
            with self.assertRaises(ValueError):
                self.request('revise', **{**req,'changes':{**req['changes'],**delta}})
        result = self.request('revise', **req)
        self.assertEqual(self.snapshot(result,'nep.in').read_bytes(), original.replace(b'5 4', b'5 4.5'))
        self.assertEqual(self.snapshot(parent,'nep.in').read_bytes(), original)
        self.assertEqual(len(self.service.store.list('cluster-run')), 2)
        self.assertEqual(self.transport, [])

    def test_expanded_cadences_and_mttk_edit_only_the_selected_operand(self):
        original = (b'time_step 1\r\nvelocity 233 seed 17\r\n'
                    b'ensemble npt_mttk temp 260 290 x 1 2 y 3 4 tperiod 50 pperiod 200 # keep 290, 4, 200\r\n'
                    b'dump_xyz -1 0 200 traj.xyz force\r\ndump_exyz 100 1\r\ndump_thermo 100\r\ndump_restart 100\r\n'
                    b'run 10\r\nrun 6\r\nensemble npt_mttk temp 260 290 x 1 2 y 3 4 tperiod 50 pperiod 200\r\nrun 7\r\n')
        sibling = self.prepare('unchanged-other-run', native=original)
        for case, line, command, index, old, new, expected_line in (
                ('temperature', 3, 'ensemble', 4, '290', '295', b'ensemble npt_mttk temp 260 295 x 1 2 y 3 4 tperiod 50 pperiod 200 # keep 290, 4, 200'),
                ('pressure', 3, 'ensemble', 10, '4', '5', b'ensemble npt_mttk temp 260 290 x 1 2 y 3 5 tperiod 50 pperiod 200 # keep 290, 4, 200'),
                ('tperiod', 3, 'ensemble', 12, '50', '55', b'ensemble npt_mttk temp 260 290 x 1 2 y 3 4 tperiod 55 pperiod 200 # keep 290, 4, 200'),
                ('pperiod', 3, 'ensemble', 14, '200', '210', b'ensemble npt_mttk temp 260 290 x 1 2 y 3 4 tperiod 50 pperiod 210 # keep 290, 4, 200'),
                ('xyz', 4, 'dump_xyz', 3, '200', '120', b'dump_xyz -1 0 120 traj.xyz force'),
                ('exyz', 5, 'dump_exyz', 1, '100', '30', b'dump_exyz 30 1'),
                ('velocity', 2, 'velocity', 1, '233', '245', b'velocity 245 seed 17')):
            with self.subTest(case=case):
                parent = self.prepare(case, native=original)
                req = self.revision(parent, key='edit-'+case, line=line, command=command, schema=2,
                                    operands=[{'index':index,'old':old}], value=new)
                patch = req['changes']['input_patch']
                for changed in ({'operands':[{'index':index,'old':'999'}]}, {'line':8},
                                *([{'value':'199'}] if case == 'pperiod' else []),
                                *([{'operands':[{'index':1,'old':'-1'}]}] if case == 'xyz' else []),
                                *([{'operands':[{'index':2,'old':'1'}]}] if case == 'exyz' else [])):
                    with self.assertRaises(ValueError):
                        self.request('revise', **{**req, 'changes':{**req['changes'], 'input_patch':{**patch, **changed}}})
                with self.assertRaises(ValueError):
                    self.request('revise', **{**req, 'changes':{**req['changes'], 'resources':{**parent['resources'], 'queue':'other'}}})
                self.assertNotIn('superseded_by', self.clusters.raw(parent['id']))
                child = self.request('revise', **req)
                expected = original.split(b'\r\n')
                expected[line-1] = expected_line
                expected = b'\r\n'.join(expected)
                receipt = self.request('input', run_id=child['id'], name='run.in')
                self.assertEqual((receipt['text'].encode(), receipt['sha256']), (expected, hashlib.sha256(expected).hexdigest()))
                self.assertEqual(self.snapshot(child).read_bytes(), expected)
                self.assertEqual(self.snapshot(child, 'model.xyz').read_bytes(), self.snapshot(parent, 'model.xyz').read_bytes())
                self.assertEqual(child['parameters'], {})
                self.assertEqual(child['revision_of'], parent['id'])
                self.assertEqual(self.snapshot(parent).read_bytes(), original)
                self.assertEqual(Path(parent['local_inputs']['run.in']).read_bytes(), original)
        self.assertEqual(self.snapshot(sibling).read_bytes(), original)
        self.assertEqual(self.transport, [])

    def test_displacement_is_independent_but_does_not_repair_fixed_dt_conflict(self):
        parent = self.prepare('displacement', native=b'time_step 1 0.01 # bound\nrun 10\n', parameters={'time_step_fs':1})
        def revision(index, old, value, **changes):
            return self.revision(parent, schema=2, line=1, command='time_step', operands=[{'index':index,'old':old}], value=value, changes=changes)
        for req in (revision(1, '1', '2', parameters={'time_step_fs':2}), revision(2, '0.01', '0'), revision(2, '0.01', '-0.02'),
                    revision(2, '0.01', '0.02', parameters={'time_step_fs':2}), revision(2, '0.01', '0.02', parameters={})):
            with self.assertRaises(ValueError):
                self.request('revise', **req)
        child = self.request('revise', **revision(2, '0.01', '0.02'))
        self.assertEqual(self.snapshot(child).read_bytes(), b'time_step 1 0.02 # bound\nrun 10\n')
        self.assertEqual(child['parameters'], {'time_step_fs':1})
        with self.assertRaisesRegex(ValueError, 'fixed time_step'):
            Adapter('gpumd.md').input_contract(child, self.snapshot(child).parent)
        self.assertEqual(self.snapshot(parent).read_bytes(), b'time_step 1 0.01 # bound\nrun 10\n')
        self.assertEqual(self.transport, [])

    def test_nep_pinned_order_and_explicit_missing_weight_with_crlf(self):
        text = b'\xef\xbb\xbftype 2 H O\r\nn_max 2  2 # order\r\nbasis_size 3 4\r\n# lambda_f 99'
        parent = self.prepare('orders', 'nep.train', native=text)
        receipt = self.request('input', run_id=parent['id'], name='nep.in')
        self.assertEqual(receipt['revision_nep_detail_parser'], native.NEP_DETAIL_PARSER)
        req = self.revision(parent, name='nep.in', schema=2, line=2, command='n_max', operands=[{'index':2,'old':'2'}], value='3')
        child = self.request('revise', **req)
        next_text = text.replace(b'n_max 2  2', b'n_max 2  3')
        self.assertEqual(self.snapshot(child, 'nep.in').read_bytes(), next_text)
        self.assertNotIn(b'lambda_v', next_text)
        insert = self.revision(child, key='explicit-force', name='nep.in', schema=2, line=4, command='lambda_f', operands=[], value='0.25')
        for changed in ({'line':3}, {'command':'n_max'}, {'value':'nan'}, {'value':'1\nlambda_e 1'}, {'schema':1}):
            patch = {**insert['changes']['input_patch'], **changed}
            with self.assertRaises(ValueError):
                self.request('revise', **{**insert, 'changes':{**insert['changes'], 'input_patch':patch}})
        new = self.request('revise', **insert)
        self.assertEqual(self.snapshot(new, 'nep.in').read_bytes(), next_text+b'\r\nlambda_f 0.25')
        self.assertEqual(self.snapshot(child, 'nep.in').read_bytes(), next_text)
        self.assertEqual(self.snapshot(parent, 'nep.in').read_bytes(), text)
        with self.assertRaisesRegex(ValueError, 'not uniquely absent'):
            self.request('revise', **self.revision(new, key='duplicate-force', name='nep.in', schema=2, line=5, command='lambda_f', operands=[], value='0.5'))
        duplicate_text = text+b'\r\nn_max 2 2'
        ambiguous = self.prepare('duplicate-nep', 'nep.train', native=duplicate_text)
        before = self.clusters.raw(ambiguous['id'])
        with self.assertRaisesRegex(ValueError, 'ambiguous'):
            self.request('revise', **self.revision(ambiguous, key='reject-duplicate-n-max', name='nep.in', schema=2,
                                                   line=2, command='n_max', operands=[{'index':2,'old':'2'}], value='3'))
        after = self.clusters.raw(ambiguous['id'])
        self.assertEqual(after, before)
        self.assertEqual(after['status'], 'draft')
        self.assertIsNone(after['job_id'])
        self.assertFalse(after.get('submit_attempted'))
        self.assertEqual(self.snapshot(ambiguous, 'nep.in').read_bytes(), duplicate_text)
        self.assertEqual(Path(ambiguous['local_inputs']['nep.in']).read_bytes(), duplicate_text)
        self.assertCountEqual([run['id'] for run in self.service.store.list('cluster-run')],
                              [parent['id'], child['id'], new['id'], ambiguous['id']])
        self.assertEqual(self.transport, [])

    def test_revoked_profile_and_swapped_attachment_do_not_publish_native_child(self):
        run = self.prepare('original-permission', native=b'run 10\n')
        req = self.revision(run, schema=2, line=1)
        with self.assertRaises(ValueError):
            self.request('revise', **{**req, 'changes':{**req['changes'],
                'inputs':{**run['local_inputs'], 'model.xyz':str(self.inputs/'another'/'model.xyz')}}})
        replacement = self.service.store.get('cluster', self.profile)
        self.clusters.register(replacement)
        readonly = self.request('input', run_id=run['id'], name='run.in')
        self.assertEqual((readonly['editable'], readonly['text']), (False, 'run 10\n'))
        self.assertNotIn('revision_edit_schema', readonly)
        with self.assertRaises(PermissionError):
            self.request('revise', **req)
        self.assertEqual(len(self.service.store.list('cluster-run')), 1)
        self.assertEqual(self.snapshot(run).read_bytes(), b'run 10\n')
        self.assertEqual(self.transport, [])

    def test_release_nep_pin_alone_does_not_grant_unverified_detail_grammar(self):
        profile = self.clusters.register({'name':'release NEP', 'scheduler':'slurm', 'target':'fixture@example.test',
            'ssh_client':'/usr/bin/ssh', 'remote_root':'/fixture/private-runs', 'queue':'owned',
            'environment':{'executables':{'python':'/usr/bin/python3', 'nep':'/fixture/nep'},
                           'native_input_parsers':{'nep':{'package':'gpu-sampling', 'revision':native.PIN, 'executable':'/fixture/nep'}}}})['id']
        self.project['policy']['clusters'].append(profile)
        self.service.store.put('project', self.project)
        text = b'type 1 Cu\nn_max 2 2\n'
        run = self.prepare('release-nep', 'nep.train', native=text, profile=profile)
        receipt = self.request('input', run_id=run['id'], name='nep.in')
        self.assertEqual(receipt['revision_source_pin'], native.PIN)
        self.assertNotIn('revision_nep_detail_parser', receipt)
        with self.assertRaises(ValueError):
            self.request('revise', **self.revision(run, name='nep.in', schema=2, line=2, command='n_max', operands=[{'index':2,'old':'2'}], value='3'))
        self.assertEqual(self.snapshot(run, 'nep.in').read_bytes(), text)
        self.assertEqual(self.transport, [])

    def test_pinned_equal_endpoints_stay_independent_without_a_scalar(self):
        original = b'ensemble nvt_ber 270 270 100\nrun 10\n'
        run = self.prepare('equal', native=original)
        pair = [{'index':2,'old':'270'}, {'index':3,'old':'270'}]
        with self.assertRaisesRegex(ValueError, 'explicit scalar mirror'):
            self.request('revise', **self.revision(run, schema=2, line=1, command='ensemble', operands=pair, value='280'))
        child = self.request('revise', **self.revision(run, schema=2, line=1, command='ensemble', operands=pair[1:], value='280'))
        self.assertEqual(self.snapshot(child).read_bytes(), b'ensemble nvt_ber 270 280 100\nrun 10\n')
        self.assertEqual(child['parameters'], {})
        self.assertEqual(self.snapshot(run).read_bytes(), original)
        self.assertEqual(self.transport, [])

    def test_expanded_parser_needs_original_registration_and_unique_operand(self):
        for case, profile, text, params, index, old in (
                ('legacy', self.legacy_profile, b'ensemble nvt_ber 270 270 100\nrun 10\n', {}, 3, '270'),
                ('ramp-mirror', self.profile, b'ensemble nvt_ber 270 300 100\nrun 10\n', {'temperature':270}, 3, '300'),
                ('duplicate-temp', self.profile, b'ensemble nvt_mttk temp 260 270 temp 270 300\nrun 10\n', {}, 4, '270'),
                ('unknown-before', self.profile, b'ensemble nvt_mttk future 5 temp 270 300\nrun 10\n', {}, 6, '300')):
            parent = self.prepare(case, profile=profile, native=text, parameters=params)
            with self.subTest(case=case), self.assertRaises(ValueError):
                self.request('revise', **self.revision(parent, key='reject-'+case, schema=2, line=1, command='ensemble',
                                                       operands=[{'index':index,'old':old}], value='295'))
            self.assertNotIn('superseded_by', self.clusters.raw(parent['id']))
            if case == 'legacy':
                receipt = self.request('input', run_id=parent['id'], name='run.in')
                self.assertEqual((receipt['editable'], receipt['revision_edit_schema']), (False, 1))
                child = self.request('revise', **self.revision(parent, key='legacy-steps', line=2))
                self.assertEqual(self.snapshot(child).read_bytes(), text.replace(b'run 10', b'run 14'))
        for label, package, revision in (('impostor', 'third-party', native.PIN), ('other-pin', 'gpu-sampling', '0'*40)):
            project = self.service.store.get('project', self.project['id'])
            profile = self.register_profile(pinned=True, md_pin=revision, package=package)
            policy = project['policy']
            self.project = self.service.store.put('project', {
                **project,
                'policy': {**policy, 'clusters': [*policy['clusters'], profile]},
            })
            run = self.prepare(label, profile=profile)
            self.assertNotIn('revision_edit_schema', self.request('input', run_id=run['id'], name='run.in'))
            with self.assertRaises(ValueError):
                self.request('revise', **self.revision(run, key=label+'-edit', schema=2))
            child = self.request('revise', run_id=run['id'], expected_revision=run['action_revision'], changes={'name':'Ordinary'})
            self.assertEqual(child['name'], 'Ordinary')
        self.assertEqual(self.transport, [])

    def test_frozen_graph_submit_and_managed_cancel_are_rejected_before_transport(self):
        for schema in (1, 2):
            run = self.prepare('graph-'+str(schema))
            self.service.store.put('cluster-run', {**self.clusters.raw(run['id']), 'studio_workflow_binding':{'schema_version':schema}})
            with self.assertRaises(PermissionError):
                self.request('submit', run_id=run['id'], expected_revision=run['action_revision'])
        child = self.prepare('managed')
        self.service.store.put('cluster-run', {**self.clusters.raw(child['id']), 'status':'running', 'managed_child':{'id':'owner'}})
        with self.assertRaises(PermissionError):
            self.request('cancel', run_id=child['id'], expected_revision=child['action_revision'])
        self.assertEqual(self.transport, [])

    def test_frozen_graph_managed_and_attempted_records_do_not_revise(self):
        for index, frozen in enumerate(({'studio_workflow_binding':{'schema_version':1}}, {'studio_workflow_binding':{'schema_version':2}},
                                        {'managed_child':{'id':'owner'}}, {'bound_invocation':{'owner':{'kind':'conversation'}}},
                                        {'submit_attempted':True}, {'migration_origin':{'run_id':'retired'}})):
            run = self.prepare('frozen-'+str(index))
            self.service.store.put('cluster-run', {**self.clusters.raw(run['id']), **frozen})
            with self.assertRaises((ValueError, PermissionError)):
                self.request('revise', **self.revision(run))
            with self.assertRaises((ValueError, PermissionError)):
                self.request('revise', run_id=run['id'], changes={'name':'should not be created'})
        self.assertEqual(len(self.service.store.list('cluster-run')), 6)
        self.assertEqual(self.transport, [])


if __name__ == '__main__':
    unittest.main()
