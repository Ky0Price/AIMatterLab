"""Local MAGUS contract and authority checks; no scientific program is launched."""
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from studio_worker.compute.service import Service
from studio_worker.infrastructure.util import digest
from studio_worker.tools import engine_contracts, magus_adapter as magus
from studio_worker.tools.adapters import allocated_gpu, run_process_env
from studio_worker.transport.mcp import tools
from studio_worker.transport.routes import dispatch


@unittest.skipUnless(os.name == 'posix', 'Linux Worker and Git fixture')
class MagusCPU(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.repo = self.root / 'magus'
        self.repo.mkdir()
        self.manifest = self.repo / 'aimlab-tools/manifest.json'
        self.manifest.parent.mkdir()
        source = self.repo / 'main.py'
        source.write_text('# Synthetic checkout; never executed.\n')
        functions = []
        for engine in magus.ENGINES:
            rule = engine_contracts.rule(engine)
            if 'aimlab_function_id' not in rule:continue  # Native utilities are not in the upstream six-function declaration.
            name = rule['aimlab_function_id']
            required, optional, defaults = magus.PORTS[name]
            functions.append({'id': name, 'entrypoint': 'main.py',
                              'inputs': [{'id': port, 'required': port in required} for port in required | optional],
                              'parameters': [{'id': key, 'default': value, 'type': 'integer' if type(value) is int else 'string'} for key, value in defaults.items()],
                              'operation': {'command': rule['declaration_command']}})
        self.manifest.write_text(json.dumps({'schema_version': 1, 'id': 'magus', 'functions': functions}))
        self.git('init', '-q')
        self.git('add', '.')
        self.git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Fixture')
        commit, sha = self.git('rev-parse', 'HEAD'), digest(self.manifest)
        files = [{'path': file.relative_to(self.repo).as_posix(), 'size': file.stat().st_size, 'sha256': digest(file)} for file in (self.manifest, source)]
        binding = hashlib.sha256(f'studio.aimlab-tools/1\0magus\0{commit}\0{sha}\0'.encode())
        for file in files:
            binding.update(f'{file["path"]}\0{file["size"]}\0{file["sha256"]}\n'.encode())
        prefix = self.root / 'venv'
        (prefix / 'bin').mkdir(parents=True)
        (prefix / 'pyvenv.cfg').write_text('Fixture only\n')
        python = prefix / 'bin/python'
        python.symlink_to(sys.executable)
        self.cli = prefix / 'bin/magus'
        self.cli.write_text(f'#!{python}\nraise AssertionError("Never execute a fixture CLI")\n')
        self.cli.chmod(0o700)
        self.service = Service(self.root / 'worker', schedule=False)
        self.addCleanup(self.service.store.db.close)
        self.addCleanup(self.service.close)
        self.environment = self.service.register_environment({'id':'fixture', 'name':'Fixture', 'repositories':{'magus':str(self.repo)},
            'executables':{'python':str(python), 'magus':str(self.cli)}, 'magus_source':{'source_commit':commit,
            'manifest_sha256':sha, 'declaration_sha256':binding.hexdigest(), 'files':files}}, _verified_magus=True)
        self.project = self.service.register_project({'id':'test', 'name':'Test MAGUS', 'policy':{'engines':list(magus.ENGINES),
            'input_roots':[str(self.root / 'inputs')], 'environments':['fixture'], 'max_seconds':90}})
        (self.root / 'inputs').mkdir()

    def git(self, *args):
        return subprocess.check_output(['git', '-C', str(self.repo), *args], text=True, timeout=10).strip()

    def spec(self, **overrides):
        return {'project_id':'test', 'environment_id':'fixture', 'idempotency_key':'fixture', 'engine':'magus.doctor',
                'gpu':0, 'max_seconds':30, 'inputs':{}, **overrides}

    def test_cpu_is_opt_in_and_does_not_allocate_a_gpu(self):
        self.assertIsNone(allocated_gpu({'engine':'magus.doctor','gpu':0}))
        self.assertEqual(run_process_env({'engine':'magus.doctor','gpu':0,'environment_snapshot':self.environment})['CUDA_VISIBLE_DEVICES'], '')
        default = self.service.register_project({'name':'Legacy defaults','policy':{'input_roots':['/tmp']}})
        self.assertFalse(set(default['policy']['engines']) & set(magus.ENGINES))
        with self.assertRaisesRegex(PermissionError, 'gpu=0'):
            self.service.prepare(self.spec(gpu=1))
        with self.assertRaisesRegex(PermissionError, 'not authorized'):
            self.service.prepare(self.spec(project_id=default['id']))

    def test_additive_update_preserves_exact_prior_registration_but_not_changed_runtime(self):
        rules={e:engine_contracts.rule(e) for e in magus.ENGINES if e!='magus.update'}
        prior={**magus.runtime_identity(self.environment),'contract_sha256':hashlib.sha256(json.dumps(rules,sort_keys=True).encode()).hexdigest()}
        env={**self.environment,'magus_registered_runtime':prior};self.assertEqual(magus.runtime_identity(env),prior)
        wrong={**prior,'contract_sha256':'0'*64}
        with self.assertRaisesRegex(ValueError,'contract changed'):magus.runtime_identity({**env,'magus_registered_runtime':wrong})
        self.cli.write_text(self.cli.read_text()+'# changed runtime\n')
        with self.assertRaisesRegex(ValueError,'changed'):magus.runtime_identity(env)

    def test_gpu_training_requires_authorization_and_verified_binary(self):
        spec=self.spec(engine='magus.search',gpu=2,parameters={'use_ml':True,'train_nep':True})
        self.assertEqual(allocated_gpu(spec),2)
        with self.assertRaisesRegex(PermissionError,'GPU is not authorized'):self.service.authorize(spec)
        with self.assertRaisesRegex(ValueError,'training executable'):run_process_env({**spec,'environment_snapshot':self.environment})
        with self.assertRaises(PermissionError):self.service.register_environment({'name':'unreviewed','magus_trainer':'/usr/bin/true'})
        env={**self.environment,'magus_trainer':str(self.cli)};env['magus_registered_runtime']=magus.runtime_identity(env)
        self.assertEqual(run_process_env({**spec,'environment_snapshot':env})['CUDA_VISIBLE_DEVICES'],'2')
        self.assertNotIn('AIMATTERLAB_NEP_EXECUTABLE',run_process_env({**spec,'parameters':{'use_ml':True},'environment_snapshot':env}))
        self.cli.write_text(self.cli.read_text()+'# changed\n')
        with self.assertRaisesRegex(ValueError,'changed'):magus.runtime_identity(env)

    def test_worker_exposes_cpu_to_local_mcp_with_existing_submission_policy(self):
        schemas = {entry['name']:entry['inputSchema'] for entry in tools()}
        def engines(name):
            return schemas[name]['properties']['spec']['properties']['engine']['enum']
        self.assertIn('magus.generate', engines('prepare_run'))
        self.assertNotIn('magus.generate', engines('prepare_cluster_run'))
        run = dispatch(self.service,'POST','/api/runs/prepare',{'spec':self.spec()})
        self.assertEqual(run['origin'],'agent')
        self.assertEqual(run['command'], [str(self.cli),'doctor','--scheduler','none','--json'])
        self.assertEqual(run['status'],'draft')
        # Removing the human's project grant between prepare and submit must take effect.
        self.service.register_project({**self.project, 'policy':{**self.project['policy'],'engines':[]}})
        with self.assertRaisesRegex(PermissionError, 'not authorized'):
            dispatch(self.service,'POST','/api/run/submit',{'run_id':run['id']})
        with self.assertRaises(PermissionError):
            dispatch(self.service,'POST','/api/tool-magus/environment',{})
        with self.assertRaisesRegex(PermissionError, 'local CPU'):
            self.service.clusters.prepare({'engine':'magus.doctor'})
        self.assertEqual(self.service.store.run(run['id'])['status'],'draft')

    def test_reject_unknown_ports_foreign_roots_and_injected_runtime(self):
        path = self.root / 'inputs/config.yaml'
        path.write_text('symbols: [Al]\n')
        with self.assertRaisesRegex(ValueError,'Unsupported MAGUS inputs'):
            self.service.prepare(self.spec(engine='magus.generate',inputs={'unrelated.yaml':str(path)}))
        with self.assertRaisesRegex(ValueError,'outside the authorized roots'):
            self.service.prepare(self.spec(engine='magus.generate',inputs={'config.yaml':str(self.manifest)}))
        with self.assertRaisesRegex(ValueError,'worker-owned'):
            self.service.prepare(self.spec(magus_runtime={}))
        run = self.service.prepare(self.spec(engine='magus.generate',inputs={'config.yaml':str(path)}))
        self.assertEqual(run['command'],[str(self.cli),'generate','-i','config.yaml','-j','1'])
        self.assertEqual(run['snapshots'][0]['sha256'], digest(path))

    def test_version_and_runtime_drift_stop_launch(self):
        run = self.service.prepare(self.spec())
        self.service.verify_snapshot(run)
        original = self.manifest.read_bytes()
        self.manifest.write_bytes(original+b'\n')
        with self.assertRaisesRegex(ValueError,'checkout changed'):
            self.service.submit(run['id'])
        self.manifest.write_bytes(original)
        self.cli.write_text(self.cli.read_text()+'# New runtime\n')
        with self.assertRaisesRegex(ValueError,'runtime identity changed'):
            self.service.verify_snapshot(run)
        self.assertEqual(self.service.store.run(run['id'])['status'],'draft')

    def test_supervisor_checks_scope_again_after_durable_claim(self):
        from studio_worker.compute.launch_protocol import LAUNCH_SCHEMA, child_launch_gate, launch_digest
        for key in ('revoked', 'environment-changed'):
            with self.subTest(key=key):
                run = self.service.prepare(self.spec(idempotency_key=key))
                launch = {'schema':LAUNCH_SCHEMA, 'protocol_version':2, 'run_id':run['id'],
                          'store_root':str(self.service.root), 'claim':key, 'magus_run':{}}
                self.service.store.update(run, status='unknown', launch_claim={
                    'token':key, 'payload_sha256':launch_digest(launch)})
                if key == 'revoked':
                    self.service.register_project({**self.project, 'policy':{**self.project['policy'], 'engines':[]}})
                    error, reason = PermissionError, 'authorization changed'
                else:
                    self.service.store.put('environment', {**self.environment, 'name':'Changed'})
                    error, reason = ValueError, 'environment changed'
                with self.assertRaisesRegex(error, reason):
                    with child_launch_gate(run['directory'], launch):
                        self.fail('The child must not start')
                self.assertTrue(self.service.store.run(run['id']).get('child_start_intent'))
                self.assertFalse((Path(run['directory']) / 'child.start.json').exists())
                current = self.service.store.get('project', self.project['id'])
                self.project = self.service.register_project({**self.project, 'revision':current['revision']})
                self.service.store.put('environment', self.environment)

    def test_diagnostic_exit_is_route_and_report_specific(self):
        report = self.root / 'report.json'
        report.write_text(json.dumps({'status':'matched','matches':[{'code':'observed'}]}))
        got = magus.completion({'engine':'magus.explain-error'},self.root,1,{})
        self.assertEqual(got['diagnostic_status'],'matched')
        with self.assertRaisesRegex(ValueError,'did not pass'):
            magus.completion({'engine':'magus.doctor'},self.root,1,{})
        report.write_text(json.dumps({'status':'unmatched','matches':[]}))
        with self.assertRaisesRegex(ValueError,'did not pass'):
            magus.completion({'engine':'magus.explain-error'},self.root,3,{})

    def test_restart_binding_cannot_be_supplied_to_generic_prepare(self):
        for key in ('magus_restart','_magus_restart'):
            with self.subTest(key=key),self.assertRaisesRegex(ValueError,'worker-owned'):
                self.service.prepare({**self.spec(),key:{'parent_run':'unowned','files':{}}})
        with self.assertRaisesRegex(ValueError,'dedicated'):
            self.service.prepare(self.spec(parent_run='unowned'))

    def test_bound_input_size_and_snapshot_identity(self):
        config = self.root / 'inputs/config.yaml'
        config.write_bytes(b'x' * (magus.input_byte_limit('config.yaml') + 1))
        spec = self.spec(engine='magus.generate', inputs={'config.yaml':str(config)})
        with self.assertRaisesRegex(ValueError, 'input exceeds the byte budget'):
            self.service.prepare(spec)
        config.write_text('symbols: [Al]\n')
        run = self.service.prepare(spec)
        config.write_text('symbols: [Cu]\n')
        self.service.verify_snapshot(run)
        (Path(run['directory']) / 'results/config.yaml').write_text('symbols: [Au]\n')
        with self.assertRaisesRegex(ValueError, 'Input changed after preparation'):
            self.service.verify_snapshot(run)

    def test_registered_environment_cannot_be_replaced_via_generic_api(self):
        for value in (self.environment, {'id':'magus-forged','name':'Other','executables':{}},
                      {'id':'fixture','name':'Other','executables':{'magus':str(self.cli)}}):
            with self.assertRaisesRegex(PermissionError, 'reviewed MAGUS'):
                dispatch(self.service, 'POST', '/api/environments', value, admin=True)

    def test_yaml_guard_rejects_invalid_modes_and_paths(self):
        try:
            from studio_worker.tools.magus_cpu_input import check
        except ModuleNotFoundError as error:
            if error.name != 'yaml':
                raise
            self.skipTest('Run using an interpreter with PyYAML')
        path = self.root / 'config.yaml'
        cases = [('symbols: [Al]\nsymbols: [Cu]', 'unique string keys'),
                 ('symbols: &s [Al]\nformula: *s', 'aliases'),
                 ('structureType: layer', 'bulk structures'),
                 ('MainCalculator: {calculator: emt, mode: parallel, jobPrefix: EMT}', 'serial mode'),
                 ('MainCalculator: {calculator: lj, mode: serial, jobPrefix: ../LJ}', 'jobPrefix'),
                 ('MainCalculator: {calculator: unknown-program, mode: serial, jobPrefix: BAD}', 'EMT/LJ')]
        for text, reason in cases:
            with self.subTest(text=text):
                path.write_text(text)
                with self.assertRaisesRegex(ValueError, reason):
                    check('calculate', {}, self.root)
