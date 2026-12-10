"""Scoped worker route + SQLite fixture; never launch an engine or scheduler."""
import hashlib
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from studio_worker.compute.cluster import Clusters
from studio_worker.compute.cluster_input_revision import PIN
from studio_worker.service import Service
from studio_worker.transport.routes import dispatch


MAIN = b'potential nep.txt\r\nensemble nve\r\ntime_step 1 0.01\r\nOPES bias.pt GAScfg.yaml # original\r\nrun 50\r\n'
CONFIG = '# cv_log_interval: 200; comment 10 — 留存\r\ncv_size: 1\n  cv_log_interval \t:  +0010\t # keep 10\r\ncv_storage_interval: 10'.encode()
NEXT = CONFIG.replace(b'+0010', b'25', 1)


def sha(data):
    return hashlib.sha256(data).hexdigest()


class ClusterModuleConfigTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name).resolve()
        self.inputs = root / 'inputs'
        self.inputs.mkdir()
        self.service = Service(root / 'worker', schedule=False)
        self.addCleanup(self.service.store.db.close)
        self.addCleanup(self.service.close)

        def forbidden(*args, **kwargs):
            self.fail('No transport, scheduler or scientific execution is allowed in this fixture')

        self.service.clusters = self.clusters = Clusters(self.service, transport=forbidden)
        self.pinned = self.register(PIN)
        self.legacy = self.register(None)
        self.other = self.register('b' * 40)
        self.project = self.service.register_project({'name':'fixture', 'policy':{
            'clusters':[self.pinned, self.legacy, self.other], 'input_roots':[str(self.inputs)]}})

    def register(self, pin):
        exe = '/fixture/gpu-sampling'
        env = {'executables':{'python':'/usr/bin/python3', 'gpu-sampling':exe}}
        if pin:
            env['native_input_parsers'] = {'gpu-sampling':{'package':'gpu-sampling', 'executable':exe, 'revision':pin}}
        return self.clusters.register({'name':'fixture', 'scheduler':'slurm', 'target':'fixture@example.test',
            'ssh_client':'/fixture/never-run/ssh', 'remote_root':'/fixture/never-dispatched', 'queue':'fixture', 'environment':env})['id']

    def post(self, route, *, admin=True, **body):
        return dispatch(self.service, 'POST', '/api/cluster/' + route, body, admin)

    def prepare(self, name, *, main=MAIN, config=CONFIG, profile=None):
        folder = self.inputs / name
        folder.mkdir()
        files = {'run.in':main, 'GAScfg.yaml':config, 'model.xyz':b'fixture xyz', 'bias.pt':b'fixture bias', 'nep.txt':b'fixture potential'}
        for filename, data in files.items():
            (folder / filename).write_bytes(data)
        return self.post('prepare', spec={'name':name, 'engine':'gpumd.sampling', 'cluster_id':profile or self.pinned,
            'project_id':self.project['id'], 'idempotency_key':name, 'max_seconds':60,
            'inputs':{filename:str(folder / filename) for filename in files}, 'resources':{'gpus':1},
            'parameters':{'mode':'opes', 'bias_file':'bias.pt', 'structure_file':'model.xyz', 'cv_size':1,
                          'cutoff':3, 'time_step_fs':1}})  # Unrelated constrained-dt declaration is not repaired.

    def read(self, row, *, admin=True):
        return self.post('input', admin=admin, run_id=row['id'], name='GAScfg.yaml')

    def revise(self, row, *, admin=True, key='new-child', extra=None, **patch):
        operation = {'kind':'opes_cv_log_interval', 'name':'GAScfg.yaml', 'sha256':sha(CONFIG),
                     'run_in':{'line':4, 'sha256':sha(MAIN)}, 'line':3, 'old':'+0010', 'value':'25', **patch}
        return self.post('revise', admin=admin, run_id=row['id'], expected_revision=row['action_revision'],
                         changes={'input_patch':operation, 'idempotency_key':key, **(extra or {})})

    @staticmethod
    def snapshot(row, name):
        return Path(row['directory']) / 'simulation' / name

    def test_exact_copy_receipts_and_one_child(self):
        parent, sibling = self.prepare('parent'), self.prepare('sibling')
        health = dispatch(self.service, 'GET', '/api/health', {})
        self.assertEqual(health['cluster_module_config_revision_schema'], 1)
        original = self.read(parent)
        self.assertEqual(original['module_config_revision'], {'schema':1, 'source_pin':PIN,
            'run_in':{'line':4, 'sha256':sha(MAIN)}, 'line':3, 'old':'+0010'})
        self.assertNotIn('module_config_revision', self.read(parent, admin=False))
        with self.assertRaises(PermissionError):
            self.revise(parent, admin=False)
        child = self.revise(parent)
        self.assertEqual(self.revise(parent)['id'], child['id'])
        self.assertEqual(self.post('observation', run_id=child['id']), child)
        self.assertEqual(child['revision_of'], parent['id'])
        self.assertEqual((child['status'], child['job_id'], child['scientific_validation']['status']), ('draft', None, 'not_run'))
        self.assertEqual(self.clusters.raw(parent['id'])['superseded_by'], child['id'])
        self.assertEqual(len(self.service.store.list('cluster-run')), 3)
        self.assertEqual(child['parameters'], parent['parameters'])
        self.assertEqual(child['resources'], parent['resources'])
        self.assertEqual(child['command'], parent['command'])
        self.assertEqual(child['local_inputs'], parent['local_inputs'])
        fresh = self.read(child)
        self.assertEqual((fresh['run_id'], fresh['action_revision'], fresh['text'].encode(), fresh['sha256']),
                         (child['id'], child['action_revision'], NEXT, sha(NEXT)))
        self.assertEqual(fresh['module_config_revision']['old'], '25')
        for original_asset, child_asset in zip(parent['snapshots'], child['snapshots']):
            name = original_asset['name']
            before = Path(parent['local_inputs'][name]).read_bytes()
            self.assertEqual(self.snapshot(parent, name).read_bytes(), before)
            self.assertEqual(self.snapshot(sibling, name).read_bytes(), before)
            self.assertEqual(self.snapshot(child, name).read_bytes(), NEXT if name == 'GAScfg.yaml' else before)
            if name == 'GAScfg.yaml':
                self.assertEqual(child_asset['native_revision']['parent_sha256'], sha(CONFIG))
                self.assertEqual(child_asset['native_revision']['parent_run_id'], parent['id'])
                self.assertNotEqual(child_asset['source'], original_asset['source'])
            else:
                self.assertEqual(child_asset, original_asset)
        with self.assertRaises(ValueError):
            self.revise(parent, key='different-child')

    def test_rejects_non_slots_stale_evidence_and_unregistered_or_ambiguous_input(self):
        parent = self.prepare('exact')
        for patch in ({'name':'../GAScfg.yaml'}, {'sha256':'0' * 64}, {'line':2}, {'old':'10'},
                      {'value':'0'}, {'value':'1.2'}, {'value':'2147483648'}, {'value':'10'}, {'value':'2\nrun 90'},
                      {'run_in':{'line':5, 'sha256':sha(MAIN)}}, {'run_in':{'line':4, 'sha256':'0' * 64}},
                      {'path':'/not-a-slot'}, {'text':CONFIG.decode()}):
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                self.revise(parent, **patch)
        for changes in ({'inputs':{}}, {'parameters':{}}, {'resources':{'gpus':2}}, {'engine':'gpumd.md'}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.revise(parent, extra=changes)
        for name, profile, main, config in (
            ('legacy', self.legacy, MAIN, CONFIG), ('other-pin', self.other, MAIN, CONFIG),
            ('duplicate-op', self.pinned, MAIN.replace(b'run 50', b'OPES bias.pt GAScfg.yaml\nrun 50'), CONFIG),
            ('shared-op', self.pinned, MAIN.replace(b'run 50', b'GASMD bias.pt GAScfg.yaml\nrun 50'), CONFIG),
            ('redirect-op', self.pinned, MAIN.replace(b'GAScfg.yaml', b'other/GAScfg.yaml'), CONFIG),
            ('no-op', self.pinned, MAIN.replace(b'OPES', b'# OPES'), CONFIG),
            ('duplicate-key', self.pinned, MAIN, CONFIG + b'\n cv_log_interval: 99'),
            ('malformed-key', self.pinned, MAIN, CONFIG.replace(b'+0010', b'10.5')),
        ):
            with self.subTest(name=name):
                record = self.prepare(name, profile=profile, main=main, config=config)
                read = self.read(record)
                self.assertEqual(read['text'].encode(), config)
                self.assertNotIn('module_config_revision', read)
                with self.assertRaises((ValueError, PermissionError)):
                    self.revise(record, key='attempt-' + name, run_in={'line':4, 'sha256':sha(main)}, sha256=sha(config))
                self.assertFalse(self.clusters.raw(record['id']).get('superseded_by'))
        self.assertFalse(self.clusters.raw(parent['id']).get('superseded_by'))

    def test_revocation_unconfirmed_and_owners_do_not_get_a_write_receipt(self):
        parent = self.prepare('parent')
        raw = self.clusters.raw(parent['id'])
        for delta in ({'status':'unknown', 'submit_attempted':True}, {'status':'queued', 'job_id':'42'},
                      {'managed_child':{'id':'owner'}}, {'studio_workflow_binding':{'schema_version':2}},
                      {'bound_invocation':{'owner':{'kind':'installed'}}},
                      {'command':['/fixture/unregistered-executable']}):
            with self.subTest(delta=delta):
                self.service.store.put('cluster-run', {**raw, **delta})
                self.assertNotIn('module_config_revision', self.read(parent))
                with self.assertRaises((ValueError, PermissionError)):
                    self.revise(parent)
        self.service.store.put('cluster-run', raw)
        changed = Path(raw['local_inputs']['run.in'])
        changed.write_bytes(MAIN.replace(b'run 50', b'run 51'))
        self.assertNotIn('module_config_revision', self.read(parent))
        with self.assertRaises(ValueError):
            self.revise(parent)
        changed.write_bytes(MAIN)
        restricted = self.service.store.put('project', {**self.project, 'policy':{**self.project['policy'], 'engines':[]}})
        self.assertEqual(self.read(parent)['text'].encode(), CONFIG)
        self.assertNotIn('module_config_revision', self.read(parent))
        with self.assertRaises(PermissionError):
            self.revise(parent)
        self.service.store.put('project', {**restricted, 'policy':{**restricted['policy'], 'clusters':[]}})
        with self.assertRaises(PermissionError):
            self.read(parent)
        self.assertEqual(self.clusters.raw(parent['id']), raw)
        self.assertEqual(len(self.service.store.list('cluster-run')), 1)

    def test_missing_config_attachment_does_not_borrow_a_shared_filename(self):
        parent = self.prepare('parent')
        raw = self.clusters.raw(parent['id'])
        raw['snapshots'] = [asset for asset in raw['snapshots'] if asset['name'] != 'GAScfg.yaml']
        self.service.store.put('cluster-run', raw)
        with self.assertRaises(ValueError):
            self.read(parent)
        with self.assertRaises(ValueError):
            self.revise(parent)
        self.assertEqual(self.snapshot(parent, 'GAScfg.yaml').read_bytes(), CONFIG)
        self.assertEqual(len(self.service.store.list('cluster-run')), 1)
