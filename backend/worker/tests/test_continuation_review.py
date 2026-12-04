import copy
from hashlib import sha256
from itertools import product
import json
import shutil
import sqlite3
import stat
from concurrent.futures import ThreadPoolExecutor
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from studio_worker.adapters import Adapter
from studio_worker.infrastructure.run_state import RunIdempotencyConflict, RunRevisionConflict
from studio_worker.service import Service
from studio_worker.server import dispatch

class ContinuationReview(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name);self.inputs=self.root/'inputs';self.inputs.mkdir()
        (self.inputs/'model.xyz').write_text('1\nProperties=species:S:1:pos:R:3:vel:R:3\nH 0 0 0 1 2 3\n')
        (self.inputs/'nep.txt').write_text('fixture potential')
        (self.inputs/'run.in').write_text('potential nep.txt\nensemble nve\nrun 10\n')
        self.service=Service(self.root/'worker',schedule=False);self.addCleanup(lambda: (self.service.close(), self.service.store.db.close()))
        self.env=self.service.register_environment({'name':'fixture','executables':{'gpumd':sys.executable,'python':sys.executable}})
        self.project=self.service.register_project({'name':'fixture','policy':{'input_roots':[str(self.inputs)],'environments':[self.env['id']]}})
    def parent(self):
        p=self.service.prepare({'project_id':self.project['id'],'environment_id':self.env['id'],'engine':'gpumd.md','gpu':0,'max_seconds':60,'inputs':{n:str(self.inputs/n) for n in ['model.xyz','nep.txt','run.in']},'parameters':{'structure':{'has_initial_velocities':False},'dynamics':{'velocity_initialization_temperature_K':300,'steps':10}},'name':'parent','idempotency_key':'parent'})
        self.service.store.update(p,status='succeeded',exit_code=0)
        (Path(p['directory'])/'results/restart.xyz').write_bytes((self.inputs/'model.xyz').read_bytes())
        return self.service.store.run(p['id'])
    def child(self):
        p=self.parent();q={'checkpoint_files':['restart.xyz'],'continuation_run_in':str(self.inputs/'run.in'),'idempotency_key':'child'}
        return p,self.service.resume(p['id'],q)

    def reopen_worker(self):
        self.service.close()
        self.service.store.db.close()
        self.service = Service(self.root/'worker', schedule=False)

    def test_http_and_mcp_run_actions_keep_exact_revisions_above_the_safe_integer(self):
        from studio_worker.server import mcp_tool_call
        max_safe = (1 << 53) - 1
        _, draft = self.child()
        store = self.service.store
        identifier = draft['id']

        def observe():
            return dispatch(self.service, 'POST', '/api/run/status', {'run_id': identifier}, True)

        def cancel(**options):
            return dispatch(self.service, 'POST', '/api/run/cancel', {'run_id': identifier, **options}, True)

        for offset in (0, 1, 9, 99, 10**12, 10**32):
            with self.subTest(offset=offset):
                saved = {**draft, 'action_revision': max_safe + offset}
                with store.database_access(), store.db:
                    store.db.execute('UPDATE runs SET data=? WHERE id=?', (json.dumps(saved), identifier))
                if offset == 0:
                    self.assertEqual(observe()['action_revision'], max_safe)
                store.update(saved, status='queued')
                expected = f'r:{offset}'
                self.assertEqual(observe()['action_revision'], expected)
                self.assertEqual(store.run(identifier)['action_revision'], max_safe + offset + 1)
                with self.assertRaises(RunRevisionConflict):
                    cancel()
                observed_before = max_safe if offset == 0 else f'r:{offset - 1}'
                with self.assertRaises(RunRevisionConflict):
                    cancel(expected_revision=observed_before)
                for invalid in (max_safe+1, 'r:00', 'r:1\n', True):
                    with self.assertRaisesRegex(ValueError, 'Expected run revision'):
                        cancel(expected_revision=invalid)
                mcp = mcp_tool_call(self.service, {
                    'name': 'cancel_run', 'arguments': {'run_id': identifier},
                })
                self.assertTrue(mcp['isError'])
                self.assertEqual(json.loads(mcp['content'][0]['text'])['operation_state'], 'not_started')
                self.assertEqual(observe()['status'], 'queued')
                result = cancel(expected_revision=expected)
                self.assertEqual((result['status'], result['action_revision']), ('cancelled', f'r:{offset + 1}'))
                self.assertEqual(store.run(identifier)['action_revision'], max_safe + offset + 2)
        self.reopen_worker()
        self.assertEqual(observe()['action_revision'], f'r:{10**32+1}')

    def test_interrupted_revision_rolls_back_child_and_events_then_can_retry(self):
        _, parent = self.child()
        store = self.service.store
        events = store.events()
        changes = {'idempotency_key': 'atomic-review', 'max_seconds': 30}
        edits = {'run.in': 'potential nep.txt\nrun 30\n'}
        with store.database_access(), store.db:
            store.db.execute("""CREATE TEMP TRIGGER interrupt_review BEFORE UPDATE ON runs
                                BEGIN SELECT RAISE(ABORT, 'interrupted review'); END""")
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'interrupted review'):
            self.service.revise(parent['id'], changes, edits)
        self.reopen_worker()
        store = self.service.store
        self.assertEqual(store.run(parent['id']), parent)
        self.assertIsNone(store.by_key(parent['project_id'], changes['idempotency_key']))
        self.assertEqual(store.events(), events)
        revised = self.service.revise(parent['id'], changes, edits)
        self.assertEqual(store.run(parent['id'])['superseded_by'], revised['id'])
        self.assertEqual(revised['review_changes'], changes)
        self.assertEqual(len(store.events()), len(events) + 2)

    def test_lost_revision_reply_preserves_inputs_and_idempotent_receipt_after_restart(self):
        _, parent = self.child()
        changes = {'idempotency_key': 'lost-review'}
        edits = {'run.in': 'potential nep.txt\nrun 2\n'}
        add_run = self.service.store.add_run
        def lose_reply(*args, **kwargs):
            add_run(*args, **kwargs)
            raise ConnectionError('reply lost after commit')
        with patch.object(self.service.store, 'add_run', side_effect=lose_reply), self.assertRaises(ConnectionError):
            self.service.revise(parent['id'], changes, edits)
        self.reopen_worker()
        store = self.service.store
        events = store.events()
        revised = self.service.revise(parent['id'], changes, edits)
        self.assertEqual(store.run(parent['id'])['superseded_by'], revised['id'])
        self.assertEqual(json.loads((Path(revised['directory'])/'reproduction.json').read_text(encoding='utf-8')), revised)
        self.assertEqual(Path(revised['inputs']['run.in']).read_text(encoding='utf-8'), edits['run.in'])
        self.assertEqual(self.service.input_file(revised['id'], 'run.in')['text'], edits['run.in'])
        with self.assertRaisesRegex(ValueError, 'different reviewed inputs'):
            self.service.revise(parent['id'], changes, {})
        self.assertEqual(store.events(), events)

    def test_parent_submitted_during_revision_cannot_be_retired(self):
        _, parent = self.child()
        changes = {'idempotency_key': 'concurrent-review'}
        store = self.service.store
        add_run = store.add_run
        def concurrent_submission(*args, **kwargs):
            store.update(store.run(parent['id']), status='queued')
            return add_run(*args, **kwargs)
        with patch.object(store, 'add_run', side_effect=concurrent_submission), self.assertRaisesRegex(ValueError, 'changed during review'):
            self.service.revise(parent['id'], changes, {})
        self.assertEqual(store.run(parent['id'])['status'], 'queued')
        self.assertIsNone(store.by_key(parent['project_id'], changes['idempotency_key']))

    def test_review_rollback_removes_only_uncommitted_snapshots(self):
        ancestor = self.parent()
        store = self.service.store
        variants = (None, '# 续算草稿', '# continuation Δ 🧪')
        for index, (outcome, comment) in enumerate(product(('aborted', 'stale', 'committed'), variants)):
            with self.subTest(outcome=outcome, comment=comment):
                draft = self.service.resume(ancestor['id'], {
                    'idempotency_key': f'original-{index}', 'checkpoint_files': ['restart.xyz'],
                    'continuation_run_in': str(self.inputs / 'run.in'),
                })
                key = f'review-{index}'
                text = f'potential nep.txt\n{comment}\nrun 3\n' if comment is not None else None
                request = {'run_id': draft['id'], 'expected_revision': draft['action_revision'],
                           'spec': {'name': f'修订 {index}', 'idempotency_key': key}, 'edits': {'run.in': text} if text else {}}
                run_ids = {row['id'] for row in store.runs()}
                original = Path(draft['directory']) / 'simulation' / 'run.in'
                original_bytes = original.read_bytes()
                project_inputs = self.service.root / 'projects' / draft['project_id'] / 'inputs'
                sources = set(project_inputs.glob('review-*'))
                add_run = store.add_run
                observed = []

                def prepare_commit(run, **options):
                    observed.append(run)
                    if outcome == 'stale':
                        store.update(store.run(draft['id']), status='queued')
                    add_run(run, **options)
                    if outcome == 'committed':
                        raise ConnectionError('reply lost after commit')

                if outcome == 'aborted':
                    with store.database_access(), store.db:
                        store.db.execute("""CREATE TEMP TRIGGER fail_generated_review BEFORE UPDATE ON runs
                                            BEGIN SELECT RAISE(ABORT, 'aborted review'); END""")
                try:
                    with patch.object(store, 'add_run', side_effect=prepare_commit):
                        try:
                            dispatch(self.service, 'POST', '/api/run/revise', request, True)
                        except Exception as error:
                            failure = error
                        else:
                            self.fail('test interruption did not reach the revision')
                finally:
                    if outcome == 'aborted':
                        with store.database_access(), store.db:
                            store.db.execute('DROP TRIGGER fail_generated_review')

                self.assertEqual(len(observed), 1)
                prepared = observed[0]
                directory = Path(prepared['directory'])
                self.assertEqual(original.read_bytes(), original_bytes)
                self.assertFalse(original.stat().st_mode & stat.S_IWRITE)
                if outcome == 'committed':
                    self.assertIsInstance(failure, ConnectionError)
                    self.assertEqual({row['id'] for row in store.runs()}, run_ids | {prepared['id']})
                    self.assertEqual(store.run(draft['id'])['superseded_by'], prepared['id'])
                    self.assertEqual(dispatch(self.service, 'POST', '/api/run/revise', request, True)['id'], prepared['id'])
                    self.assertEqual(json.loads((directory / 'reproduction.json').read_bytes()), prepared)
                    saved = directory / 'simulation' / 'run.in'
                    self.assertFalse(saved.stat().st_mode & stat.S_IWRITE)
                    readback = dispatch(self.service, 'POST', '/api/run/input', {'run_id': prepared['id'], 'name': 'run.in'}, True)
                    self.assertEqual(readback['text'], text if text is not None else original.read_text(encoding='utf-8'))
                    self.assertEqual(readback['sha256'], sha256(saved.read_bytes()).hexdigest())
                    self.assertEqual(set(project_inputs.glob('review-*')) - sources,
                                     {Path(prepared['inputs']['run.in']).parent} if text is not None else set())
                else:
                    self.assertFalse(directory.exists(), f'uncommitted directory survived {failure!r}')
                    self.assertEqual(set(project_inputs.glob('review-*')), sources)
                    self.assertEqual({row['id'] for row in store.runs()}, run_ids)
                    if outcome == 'aborted':
                        self.assertIsInstance(failure, sqlite3.IntegrityError)
                        self.assertEqual(store.run(draft['id']), draft)
                    else:
                        self.assertIsInstance(failure, RunRevisionConflict)
                        self.assertEqual(store.run(draft['id'])['status'], 'queued')
                        self.assertIsNone(store.run(draft['id']).get('superseded_by'))
                    self.assertIsNone(store.by_key(draft['project_id'], key))

    def test_legacy_complete_receipt_only_finishes_an_unsubmitted_parent(self):
        _, parent = self.child()
        changes = {'idempotency_key': 'legacy-review'}
        revised = self.service.revise(parent['id'], changes, {})
        store = self.service.store
        for state in ('queued', 'unknown', 'running', 'succeeded'):
            original = store.update(store.run(parent['id']), status=state, superseded_by=None)
            with self.assertRaisesRegex(ValueError, 'inspect both run records'):
                self.service.revise(parent['id'], changes, {})
            self.assertEqual(store.run(parent['id']), original)
        store.update(store.run(parent['id']), status='draft')
        launch = Path(parent['directory']) / 'launch.json'
        launch.write_text('{}')
        with self.assertRaisesRegex(ValueError, 'inspect both run records'):
            self.service.revise(parent['id'], changes, {})
        launch.unlink()
        self.assertEqual(self.service.revise(parent['id'], changes, {}), revised)
        self.assertEqual(store.run(parent['id'])['superseded_by'], revised['id'])

    def test_incomplete_legacy_receipt_preserves_both_runs(self):
        _, parent = self.child()
        changes = {'idempotency_key': 'incomplete-review'}
        revised = self.service.revise(parent['id'], changes, {})
        store = self.service.store
        original = store.update(store.run(parent['id']), status='draft', superseded_by=None)
        del revised['review_changes']
        del revised['review_edit_hash']
        from studio_worker.infrastructure.store import encoded
        with store.database_access(), store.db:
            store.db.execute("UPDATE runs SET data=? WHERE id=?", (encoded(revised), revised['id']))
        with self.assertRaisesRegex(ValueError, f"Incomplete legacy review receipt for {revised['id']}"):
            self.service.revise(parent['id'], changes, {})
        self.assertEqual(store.run(parent['id']), original)
        self.assertEqual(store.run(revised['id']), revised)
    def test_review_keeps_owned_terminal_parent_and_immediate_revision_chain(self):
        p,c=self.child();changes={'max_seconds':30,'idempotency_key':'review1'}
        r=self.service.revise(c['id'],changes,{})
        self.assertEqual(r['parent_run'],p['id']);self.assertEqual(r['revision_of'],c['id'])
        self.assertEqual(self.service.revise(c['id'],changes,{})['id'],r['id'])
        r2=self.service.revise(r['id'],{'idempotency_key':'review2'},{});self.assertEqual(r2['parent_run'],p['id']);self.assertEqual(r2['revision_of'],r['id'])
        with self.assertRaisesRegex(ValueError,'Unsupported review field'):self.service.revise(r2['id'],{'parent_run':p['id'],'idempotency_key':'forged'},{})
        with self.assertRaisesRegex(ValueError,'different reviewed inputs'):self.service.revise(c['id'],{**changes,'max_seconds':20},{})

    def test_two_edits_of_one_observed_draft_publish_only_one_revision(self):
        _, draft = self.child()
        requests = [{'run_id': draft['id'], 'expected_revision': draft['action_revision'],
                     'spec': {'name': name, 'idempotency_key': name}} for name in ('edit-a', 'edit-b')]

        def revise(request):
            try:
                return dispatch(self.service, 'POST', '/api/run/revise', request, True)
            except RunRevisionConflict:
                return None

        with ThreadPoolExecutor(max_workers=2) as pool:
            result = list(pool.map(revise, requests))
        children = [run for run in result if run is not None]
        self.assertEqual(len(children), 1)
        child = children[0]
        self.assertEqual(self.service.store.run(draft['id'])['superseded_by'], child['id'])
        self.assertEqual(revise(requests[result.index(child)])['id'], child['id'])
        self.assertEqual(len(self.service.store.runs()), 3)

    def test_continuation_attempts_are_keyed_by_intent_and_survive_missing_original_input(self):
        parent = self.parent()
        parameters = {'checkpoint_files': ['restart.xyz'], 'continuation_run_in': str(self.inputs / 'run.in'),
                      'idempotency_key': 'shared-continuation'}

        def resume(options):
            return dispatch(self.service, 'POST', '/api/run/resume', {'run_id': parent['id'],
                'expected_revision': parent['action_revision'], 'parameters': options}, True)

        with ThreadPoolExecutor(max_workers=2) as pool:
            first, replay = pool.map(resume, [parameters, parameters])
        self.assertEqual(first['id'], replay['id'])
        independent = resume({**parameters, 'idempotency_key': 'independent-continuation'})
        self.assertNotEqual(independent['id'], first['id'])
        (Path(parent['directory']) / 'results' / 'restart.xyz').unlink()
        self.assertEqual(resume(parameters)['id'], first['id'])
        with self.assertRaises(RunIdempotencyConflict):
            resume({**parameters, 'checkpoint_files': ['different.xyz']})

    def assert_continuation_snapshot(self, parent, parameters, source, expected, timing, error):
        runs = {row['id'] for row in self.service.store.runs()}
        directories = set((self.service.root / 'runs').iterdir())
        original = source.read_bytes()
        mode = source.stat().st_mode
        copyfile = shutil.copyfile

        def replace():
            source.chmod(0o644)
            source.write_bytes(original + b'\nchanged during continuation')

        def changing_copy(current, destination, *args, **kwargs):
            chosen = Path(current) == source
            if chosen and timing == 'before_copy':
                replace()
            result = copyfile(current, destination, *args, **kwargs)
            if chosen and timing == 'after_copy':
                replace()
            return result

        try:
            with patch.object(shutil, 'copyfile', side_effect=changing_copy):
                try:
                    child = dispatch(self.service, 'POST', '/api/run/resume', {
                        'run_id': parent['id'], 'expected_revision': parent['action_revision'],
                        'parameters': parameters,
                    }, True)
                except ValueError as rejected:
                    self.assertEqual(timing, 'before_copy')
                    self.assertRegex(str(rejected), error)
                    self.assertNotEqual(source.read_bytes(), original)
                    self.assertEqual({row['id'] for row in self.service.store.runs()}, runs)
                    self.assertEqual(set((self.service.root / 'runs').iterdir()), directories)
                    return
            self.assertEqual(child['parent_run'], parent['id'])
            self.assertEqual({row['id'] for row in self.service.store.runs()}, runs | {child['id']})
            snapshots = {item['name']: item['sha256'] for item in child['snapshots']}
            self.assertEqual({name: snapshots[name] for name in expected}, expected)
            self.assertEqual({name: sha256((Path(child['directory']) / 'simulation' / name).read_bytes()).hexdigest()
                              for name in expected}, expected)
            self.assertEqual(source.read_bytes() == original, timing == 'unchanged')
            self.assertNotEqual(timing, 'before_copy')
        finally:
            source.chmod(0o644)
            source.write_bytes(original)
            source.chmod(mode)

    def test_continuation_inherited_inputs_match_parent_digests_at_copy(self):
        parent = self.parent()
        source = Path(parent['directory']) / 'simulation' / 'nep.txt'
        expected = {'nep.txt': next(item['sha256'] for item in parent['snapshots'] if item['name'] == 'nep.txt')}
        for timing in ('unchanged', 'before_copy', 'after_copy'):
            with self.subTest(timing=timing):
                self.assert_continuation_snapshot(parent, {
                    'checkpoint_files': ['restart.xyz'], 'continuation_run_in': str(self.inputs / 'run.in'),
                    'idempotency_key': 'inherited-' + timing,
                }, source, expected, timing, 'Inherited continuation input snapshot changed: nep.txt')

    def test_continuation_paired_manifest_and_members_match_exact_copied_bytes(self):
        files = {'run.py': 'synthetic continuation driver', 'bias.pt': 'synthetic bias', 'model.xyz': 'synthetic structure'}
        paths = {name: self.inputs / name for name in files}
        for name, contents in files.items():
            paths[name].write_text(contents)
        parent = self.service.prepare({
            'project_id': self.project['id'], 'environment_id': self.env['id'], 'engine': 'pydyn.sampling',
            'gpu': 0, 'max_seconds': 60, 'inputs': {name: str(file) for name, file in paths.items()},
            'parameters': {'structure_file': 'model.xyz', 'bias_file': 'bias.pt', 'cv_size': 1, 'cutoff': 4, 'mode': 'static'},
            'idempotency_key': 'paired-parent',
        })
        self.service.store.update(parent, status='succeeded', exit_code=0)
        parent = self.service.store.run(parent['id'])
        results = Path(parent['directory']) / 'results'
        generation = results / 'generation'
        generation.mkdir()
        members = {'md': ('md.chk', b'synthetic md checkpoint'), 'sampling': ('sampling.chk', b'synthetic sampling checkpoint')}
        manifest = {'schema': 'pydyn-pygas-pair-v1', 'files': {
            kind: {'path': name, 'sha256': sha256(contents).hexdigest()}
            for kind, (name, contents) in members.items()
        }}
        for name, contents in members.values():
            (generation / name).write_bytes(contents)
        (generation / 'pair.json').write_text(json.dumps(manifest))
        paths = {f'generation/{name}': generation / name for name in ('pair.json', *(name for name, _ in members.values()))}
        expected = {name: sha256(file.read_bytes()).hexdigest() for name, file in paths.items()}
        for name, source in paths.items():
            for timing in ('unchanged', 'before_copy', 'after_copy'):
                with self.subTest(name=name, timing=timing):
                    self.assert_continuation_snapshot(parent, {
                        'checkpoint_files': ['generation/pair.json'], 'paired_manifest': 'generation/pair.json',
                        'continuation_script': str(self.inputs / 'run.py'),
                        'idempotency_key': 'paired-' + source.name + '-' + timing,
                    }, source, expected, timing, 'Paired checkpoint hash mismatch')

    def test_same_local_submission_executes_import_checks_once(self):
        script = self.inputs / 'run.py'
        script.write_text("print('fixture; never executed')\n")
        draft = self.service.prepare({'project_id': self.project['id'], 'environment_id': self.env['id'],
            'engine': 'pydyn.md', 'gpu': 0, 'max_seconds': 30, 'inputs': {'run.py': str(script)},
            'idempotency_key': 'shared-local-submit'})
        request = {'run_id': draft['id'], 'expected_revision': draft['action_revision']}
        probing, release = threading.Event(), threading.Event()

        def probe(_):
            probing.set()
            self.assertTrue(release.wait(5))
            return {'status': 'passed'}

        def submit():
            return dispatch(self.service, 'POST', '/api/run/submit', request, True)

        with patch.object(Adapter, 'probe', side_effect=probe) as observations, patch.object(
                Adapter, 'pydyn_import_contract', return_value={'status': 'passed'}), ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(submit)
            try:
                self.assertTrue(probing.wait(5))
                second = pool.submit(submit)
                with self.assertRaisesRegex(RunRevisionConflict, 'already in progress'):
                    second.result(timeout=5)
            finally:
                release.set()
            self.assertEqual(first.result()['id'], submit()['id'])
            self.assertEqual(self.service.store.run(draft['id'])['status'], 'queued')
            self.assertEqual(observations.call_count, 1)

    def test_local_cancel_rejects_stale_view_and_records_signal_once(self):
        _, draft = self.child()
        queued = self.service.store.update(draft, status='queued')
        stale_revision = queued['action_revision']
        running = self.service.store.update(queued, status='running')
        def cancel(revision):
            return dispatch(self.service, 'POST', '/api/run/cancel', {'run_id': running['id'],
                            'expected_revision': revision}, True)

        with patch.object(Adapter, 'cancel', return_value=True) as signal:
            with self.assertRaises(RunRevisionConflict):
                cancel(stale_revision)
            self.assertFalse(self.service.store.run(running['id']).get('cancel_requested'))
            revision = running['action_revision']
            cancel(revision)
            self.assertTrue(cancel(revision)['cancellation']['signal_sent'])
            self.assertEqual(signal.call_count, 1)
    def test_owned_parent_guards_rechecked_not_added_renderer_authority(self):
        p,c=self.child();other=self.service.register_project({'name':'other','policy':{'input_roots':[str(self.inputs)],'environments':[self.env['id']]}})
        for update in [{'project_id':other['id']},{'project_id':p['project_id'],'status':'running'}]:
            self.service.store.update(p,**update)
            with self.assertRaisesRegex(PermissionError,'continuation parent'):self.service.revise(c['id'],{'idempotency_key':'blocked-'+str(update)},{})
        self.service.store.update(p,project_id=c['project_id'],status='succeeded')
        self.service.store.update(c,status='unknown')
        with self.assertRaisesRegex(ValueError,'Submitted inputs'):self.service.revise(c['id'],{'idempotency_key':'unknown'},{})

    def test_gpumd_resume_metadata_is_unknown_bound_and_does_not_mutate_parent(self):
        p=self.parent();old=copy.deepcopy(self.service.store.run(p['id']))
        q={'checkpoint_files':['restart.xyz'],'continuation_run_in':str(self.inputs/'run.in'),'idempotency_key':'metadata'}
        c=self.service.resume(p['id'],q);meta=c['continuation_metadata']
        self.assertNotIn('has_initial_velocities',c['parameters']['structure'])
        self.assertNotIn('velocity_initialization_temperature_K',c['parameters']['dynamics'])
        self.assertEqual(c['parameters']['dynamics']['steps'],10)
        self.assertEqual(meta['parameter_scope'],'inherited_unverified');self.assertIsNone(meta['checkpoint']['has_velocities'])
        self.assertEqual(meta['checkpoint']['velocity_status'],'not_checked');self.assertEqual(meta['velocity_initialization'],'no_velocity_command')
        snapshots={x['name']:x for x in c['snapshots']}
        self.assertEqual(meta['checkpoint']['sha256'],snapshots['model.xyz']['sha256']);self.assertEqual(meta['input']['sha256'],snapshots['run.in']['sha256'])
        self.assertEqual((Path(c['directory'])/'simulation/run.in').read_bytes(),(self.inputs/'run.in').read_bytes())
        self.assertEqual(self.service.store.run(p['id']),old)
        self.assertEqual(self.service.resume(p['id'],q),c)
        for status in ['running','unknown','succeeded']:
            self.service.store.update(c,status=status)
            before=copy.deepcopy(self.service.store.run(c['id']));repro=(Path(c['directory'])/'reproduction.json').read_bytes()
            self.assertEqual(self.service.resume(p['id'],q),before)
            self.assertEqual((Path(c['directory'])/'reproduction.json').read_bytes(),repro)
        (self.inputs/'other.in').write_text('run 20\n')
        with self.assertRaisesRegex(ValueError,'different request'):self.service.resume(p['id'],{**q,'continuation_run_in':str(self.inputs/'other.in')})

    def test_command_metadata_uses_actual_immutable_snapshot(self):
        p=self.parent();prepare=self.service.prepare
        def changed_input(spec, **options):
            (self.inputs/'run.in').write_text('potential nep.txt\nvelocity 300\nrun 10\n')
            return prepare(spec, **options)
        self.service.prepare=changed_input
        c=self.service.resume(p['id'],{'checkpoint_files':['restart.xyz'],'continuation_run_in':str(self.inputs/'run.in'),'idempotency_key':'changed-before-snapshot'})
        self.assertEqual(c['continuation_metadata']['velocity_initialization'],'not_checked')
        self.assertIsNone(c['continuation_metadata']['checkpoint']['has_velocities'])

    def assert_invalid_continuation_cannot_dispatch(self, child):
        with patch.object(Adapter,'probe',return_value={'status':'not_run','scope':'software fixture skips environment probe'}), patch.object(Adapter,'runtime_check',return_value={'status':'not_run','scope':'software fixture skips loader observation'}):
            result=self.service.validate(child['id'])
        self.assertEqual(result['status'],'draft');self.assertEqual(result['validation']['status'],'failed')
        self.assertIn('velocity',result['validation']['message'])
        with self.assertRaisesRegex(ValueError,'velocity'):self.service.submit(child['id'])
        # A legacy ready snapshot must also face the current first-dispatch contract.
        self.service.store.update(child,status='ready',validation={'status':'passed'})
        with self.assertRaisesRegex(ValueError,'velocity'):self.service.submit(child['id'])
        stored=self.service.store.run(child['id']);self.assertEqual(stored['status'],'ready');self.assertIsNone(stored.get('identity'))

    def test_actual_snapshot_race_cannot_validate_or_first_dispatch(self):
        p=self.parent();before=copy.deepcopy(self.service.store.run(p['id']));checkpoint=(Path(p['directory'])/'results/restart.xyz').read_bytes();prepare=self.service.prepare
        def changed(spec, **options):
            (self.inputs/'run.in').write_text('potential nep.txt\nvelocity 300\nrun 10\n')
            return prepare(spec, **options)
        self.service.prepare=changed
        c=self.service.resume(p['id'],{'checkpoint_files':['restart.xyz'],'continuation_run_in':str(self.inputs/'run.in'),'idempotency_key':'guard-race'})
        self.service.prepare=prepare
        self.assert_invalid_continuation_cannot_dispatch(c)
        self.assertEqual(self.service.store.run(p['id']),before);self.assertEqual((Path(p['directory'])/'results/restart.xyz').read_bytes(),checkpoint)

    def test_review_added_velocity_cannot_validate_or_first_dispatch(self):
        p,c=self.child();before=copy.deepcopy(self.service.store.run(p['id']));checkpoint=(Path(p['directory'])/'results/restart.xyz').read_bytes()
        r=self.service.revise(c['id'],{'idempotency_key':'guard-reviewed'},{'run.in':'potential nep.txt\nvelocity 300\nrun 10\n'})
        self.assertEqual(r['parent_run'],p['id']);self.assert_invalid_continuation_cannot_dispatch(r)
        self.assertEqual(self.service.store.run(p['id']),before);self.assertEqual((Path(p['directory'])/'results/restart.xyz').read_bytes(),checkpoint)

    def test_exact_continuation_engines_reject_actual_velocity_but_fresh_md_allows_it(self):
        directory=self.inputs;(directory/'run.in').write_text('# velocity 100 is only a comment\npotential nep.txt\n  velocity 300 # actual initialization\nrun 10\n')
        for engine in ['gpumd.md','gpumd.sampling']:
            with self.assertRaisesRegex(ValueError,'velocity'):Adapter(engine).input_contract({'parent_run':'parent','parameters':{}},directory)
        self.assertEqual(Adapter('gpumd.md').input_contract({'parameters':{}},directory)['status'],'not_run')
        p=self.parent()
        with patch.object(Adapter,'probe',return_value={'status':'not_run'}),patch.object(Adapter,'runtime_check',return_value={'status':'not_run'}):
            self.service.store.update(p,status='draft');ready=self.service.validate(p['id'])
        self.assertEqual(ready['validation']['status'],'passed');self.assertEqual(self.service.submit(p['id'])['status'],'queued')

    def test_dispatched_statuses_return_without_rechecking_or_requeueing(self):
        p,c=self.child()
        for status in ['queued','running','unknown','succeeded','failed','cancelled']:
            self.service.store.update(c,status=status)
            before=copy.deepcopy(self.service.store.run(c['id']))
            with patch.object(Adapter,'input_contract',side_effect=AssertionError('No dispatched revalidation')):
                self.assertEqual(self.service.submit(c['id']),before)
            self.assertEqual(self.service.store.run(c['id']),before)

    def test_public_prepare_and_review_cannot_forge_metadata(self):
        p,c=self.child();spec={**p,'idempotency_key':'forged','continuation_metadata':{'parameter_scope':'verified'}}
        with self.assertRaisesRegex(ValueError,'worker-owned'):self.service.prepare(spec)
        with self.assertRaisesRegex(ValueError,'worker-owned'):dispatch(self.service,'POST','/api/runs/prepare',{'spec':spec},admin=False)
        with self.assertRaisesRegex(ValueError,'Unsupported review field'):self.service.revise(c['id'],{'idempotency_key':'forged-review','continuation_metadata':{}},{})

    def test_revision_preserves_owned_metadata_and_invalidates_changed_input_claim(self):
        p,c=self.child();m=copy.deepcopy(c['continuation_metadata'])
        r=self.service.revise(c['id'],{'idempotency_key':'meta-revision'},{});self.assertEqual(r['continuation_metadata'],m)
        r2=self.service.revise(r['id'],{'idempotency_key':'meta-revision2'},{'run.in':'potential nep.txt\nvelocity 300\nrun 1\n'})
        self.assertEqual(r2['continuation_metadata']['parent_run'],p['id'])
        self.assertEqual(r2['continuation_metadata']['velocity_initialization'],'not_checked')
        self.assertNotEqual(r2['continuation_metadata']['input']['sha256'],m['input']['sha256'])
        self.assertEqual(self.service.store.run(c['id'])['continuation_metadata'],m)

    def test_model_edit_or_replacement_clears_restart_source_but_same_bytes_keep_it(self):
        p,c=self.child();original=copy.deepcopy(c['continuation_metadata'])
        same=self.inputs/'same.xyz';same.write_bytes((Path(c['directory'])/'simulation/model.xyz').read_bytes())
        r=self.service.revise(c['id'],{'idempotency_key':'same-model','inputs':{**c['inputs'],'model.xyz':str(same)}},{})
        self.assertEqual(r['continuation_metadata']['checkpoint']['source_name'],'restart.xyz')
        self.assertEqual(r['continuation_metadata']['velocity_initialization'],'no_velocity_command')
        r2=self.service.revise(r['id'],{'idempotency_key':'edited-model'},{'model.xyz':'1\nProperties=species:S:1:pos:R:3\nH 1 0 0\n'})
        metadata=r2['continuation_metadata'];self.assertIsNone(metadata['checkpoint']['source_name']);self.assertEqual(metadata['velocity_initialization'],'not_checked')
        self.assertEqual(metadata['checkpoint']['sha256'],next(x['sha256'] for x in r2['snapshots'] if x['name']=='model.xyz'))
        self.assertEqual(r2['parent_run'],p['id']);self.assertEqual(r2['revision_of'],r['id'])
        changed=self.inputs/'changed.xyz';changed.write_text('1\nProperties=species:S:1:pos:R:3\nH 2 0 0\n')
        r3=self.service.revise(r2['id'],{'idempotency_key':'replaced-model','inputs':{**r2['inputs'],'model.xyz':str(changed)}},{})
        self.assertIsNone(r3['continuation_metadata']['checkpoint']['source_name']);self.assertEqual(r3['continuation_metadata']['velocity_initialization'],'not_checked')
        self.assertEqual(self.service.store.run(c['id'])['continuation_metadata'],original)

    def test_absent_velocities_never_guessed_and_non_gpumd_unchanged(self):
        (self.inputs/'model.xyz').write_text('1\nProperties=species:S:1:pos:R:3\nH 0 0 0\n')
        p,c=self.child();self.assertIsNone(c['continuation_metadata']['checkpoint']['has_velocities'])
        (self.inputs/'run.py').write_text('print(1)\n')
        params={'structure':{'has_initial_velocities':False},'dynamics':{'velocity_initialization_temperature_K':300}}
        p=self.service.prepare({'project_id':self.project['id'],'environment_id':self.env['id'],'engine':'pydyn.md','gpu':0,'max_seconds':60,'inputs':{'run.py':str(self.inputs/'run.py')},'parameters':params,'idempotency_key':'pydyn-parent'})
        self.service.store.update(p,status='succeeded')
        (Path(p['directory'])/'results/checkpoint.dat').write_text('actual fixture')
        c=self.service.resume(p['id'],{'checkpoint_files':['checkpoint.dat'],'continuation_script':str(self.inputs/'run.py'),'idempotency_key':'pydyn-child'})
        self.assertEqual(c['parameters']['structure'],params['structure']);self.assertEqual(c['parameters']['dynamics'],params['dynamics']);self.assertNotIn('continuation_metadata',c)

if __name__=='__main__':unittest.main()
