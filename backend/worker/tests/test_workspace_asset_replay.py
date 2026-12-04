"""Generated checks of the normal workspace import route against the former row scan."""
from hashlib import sha256
import json
from pathlib import Path
from random import Random
import sqlite3
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from studio_worker.compute.service import Service
from studio_worker.infrastructure.store import encoded
from studio_worker.transport.routes import dispatch


class WorkspaceAssetReplay(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory(prefix='aimlab-asset-replay-')
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.open_service()
        self.workspace = self.call('create', {'id': 'workspace-replay', 'name': 'The workspace', 'asset_mode': 'copy'})
        self.project = self.workspace['id']

    def open_service(self):
        self.service = Service(self.root / 'worker', schedule=False)
        self.store = self.service.store
        self.addCleanup(self.store.db.close)
        self.addCleanup(self.service.close)

    def call(self, action, value, admin=True):
        return dispatch(self.service, 'POST', '/api/studio-workspace/' + action, value, admin)

    def observed(self, value, *, reference=False):
        def scan_by_path(project, path):
            return next((row for row in self.store.list('workspace-asset')
                         if row['project_id'] == project and row['path'] == path), None)

        def scan_by_id(identifier):
            return next((row for row in self.store.list('workspace-asset') if row['id'] == identifier), None)

        def capture():
            try:
                return ('returned', self.call('import', value))
            except (ValueError, KeyError, TypeError, RecursionError, sqlite3.OperationalError) as error:
                return ('raised', type(error).__name__, str(error))

        if not reference:
            return capture()
        with (
            patch.object(self.store, 'workspace_asset_by_path', scan_by_path),
            patch.object(self.store, 'workspace_asset_by_id', scan_by_id),
        ):
            return capture()

    def raw_asset(self, key, raw, *, rowid=None):
        with self.store.database_access(), self.store.db:
            self.store.db.execute("INSERT INTO objects(rowid,kind,id,data) VALUES (?, 'workspace-asset', ?, ?)",
                                  (rowid, key, raw))

    def remove_asset(self, key):
        with self.store.database_access(), self.store.db:
            self.store.db.execute("DELETE FROM objects WHERE kind='workspace-asset' AND id=?", (key,))

    def test_generated_live_replays_and_new_inputs_keep_receipts(self):
        rng = Random(55862022)
        self.assertTrue(self.store._workspace_asset_indexes)
        for index in range(32):
            role, folder = rng.choice([('structure', 'assets/structures'), ('model', 'assets/models'),
                                       ('input', 'pydyn/inputs'), ('dataset', 'datasets')])
            name = f'{rng.choice(("plain", "结构", "原料"))}-{index}-{"🔬" if index % 2 else "test"}.xyz'
            source = self.root / name
            payload = rng.randbytes(32 + index)
            source.write_bytes(payload)
            request = {'project_id': self.project, 'source': str(source), 'role': role, 'engine': 'pydyn'}
            with self.subTest(index=index, role=role), patch.object(self.store, 'list', wraps=self.store.list) as loads:
                with self.assertRaises(PermissionError):
                    self.call('import', request, admin=False)
                with self.assertRaisesRegex(ValueError, 'Unknown asset role'):
                    self.call('import', {**request, 'role': 'invalid'})
                sha = sha256(payload).hexdigest()
                receipt = self.call('import', request)
                path = Path(self.workspace['root']) / folder / (sha[:12] + '-' + name)
                self.assertEqual(receipt, {'id': self.project + '-copy-' + sha,
                    'project_id': self.project, 'name': name, 'path': str(path), 'source': str(source), 'sha256': sha,
                    'role': role, 'mode': 'copy',
                    'validation': {'status': 'not_run', 'scope': 'Asset identity only; no format, model or scientific validation'}})
                self.assertEqual(self.store.get('workspace-asset', receipt['id']), receipt)
                self.assertEqual(path.read_bytes(), payload)
                self.assertEqual(self.call('import', {**request, 'role': 'invalid'}), receipt)
                self.assertEqual(self.call('import', {**request, 'source': str(path), 'mode': 'invalid'}), receipt)
                path.write_bytes(payload + b'-changed')
                with self.assertRaisesRegex(ValueError, 'Registered workspace input changed'):
                    self.call('import', {**request, 'source': str(path)})
                with self.assertRaisesRegex(ValueError, 'Registered workspace asset changed'):
                    self.call('import', request)
                self.assertEqual(path.read_bytes(), payload + b'-changed')
                self.assertEqual(self.store.get('workspace-asset', receipt['id']), receipt)
                self.assertFalse(any(call.args == ('workspace-asset',) for call in loads.call_args_list))

    def test_generated_legacy_rows_match_the_original_scan(self):
        rng = Random(92142256)
        first = self.root / 'legacy.xyz'
        first.write_bytes(b'legacy sample\n')
        args = {'project_id': self.project, 'source': str(first)}
        saved = self.call('import', args)
        alias = self.root / 'retained-alias.xyz'
        alias.write_bytes(first.read_bytes())
        cases = ('same-path', 'payload-id', 'duplicate-owner', 'duplicate-path', 'escaped-key',
                 'missing-owner', 'missing-path', 'missing-id', 'array')
        for index, case in enumerate(rng.sample(cases * 5, len(cases) * 5)):
            earlier = rng.choice((False, True))
            key = ('!before-' if earlier else '~after-') + str(index)
            row = {**saved, 'id': key, 'name': 'legacy label ' + str(index)}
            if case == 'payload-id':
                row['id'] = saved['id']
                row['path'] = str(alias)
            if case.startswith('missing-'):
                row.pop({'missing-owner': 'project_id', 'missing-path': 'path', 'missing-id': 'id'}[case])
            raw = encoded(row)
            if case == 'duplicate-owner':
                raw = '{"project_id":"workspace-other",' + raw[1:]
            if case == 'duplicate-path':
                raw = '{"path":"/a/different/input.xyz",' + raw[1:]
            if case == 'escaped-key':
                raw = '{"path":"/a/different/input.xyz",' + raw[1:].replace('"path":', '"\\u0070ath":', 1)
            if case == 'array':
                raw = '["legacy value"]'
            self.raw_asset(key, raw, rowid=-index-1 if earlier else None)
            try:
                with self.subTest(index=index, case=case):
                    for path in (first, Path(saved['path'])):
                        request = {**args, 'source': str(path)}
                        expected = self.observed(request, reference=True)
                        self.assertEqual(self.observed(request), expected)
            finally:
                self.remove_asset(key)

    def test_no_json_reader_or_removed_index_keep_the_first_match(self):
        source = self.root / 'fallback.xyz'
        source.write_bytes(b'fallback\n')
        args = {'project_id': self.project, 'source': str(source)}
        expected = self.call('import', args)
        with patch.object(self.store, '_workspace_asset_indexes', False):
            self.assertEqual(self.call('import', args), expected)
        with self.store.database_access(), self.store.db:
            self.store.db.execute('DROP INDEX idx_workspace_asset_legacy')
        self.assertEqual(self.call('import', args), expected)

    def test_invalid_json_still_fails_even_after_a_valid_matched_row(self):
        source = self.root / 'bad-archive.xyz'
        source.write_bytes(b'known\n')
        args = {'project_id': self.project, 'source': str(source)}
        valid = self.call('import', args)
        # Recover an old database lacking the optional generic JSON indexes.
        with self.store.database_access(), self.store.db:
            for suffix in ('status', 'source', 'schedule'):
                self.store.db.execute('DROP INDEX idx_objects_kind_' + suffix)
        self.raw_asset('broken-last', '{"not-finished":')
        self.service.close()
        self.store.db.close()
        self.open_service()
        expected = self.observed(args, reference=True)
        self.assertEqual(expected[:2], ('raised', json.JSONDecodeError.__name__))
        self.assertEqual(self.observed(args), expected)
        self.remove_asset('broken-last')
        self.raw_asset('binary-nul', encoded({**valid, 'id': 'binary-nul'}) + chr(0))
        expected = self.observed(args, reference=True)
        self.assertEqual(expected[:2], ('raised', json.JSONDecodeError.__name__))
        self.assertEqual(self.observed(args), expected)

    def test_legacy_unescaped_unicode_remains_readable(self):
        source = self.root / 'actual-结构-🔬.xyz'
        payload = b'legacy Unicode path\n'
        source.write_bytes(payload)
        receipt = {'id': 'unicode-legacy', 'project_id': self.project, 'name': source.name,
                   'path': str(source), 'sha256': sha256(payload).hexdigest()}
        raw = json.dumps(receipt, ensure_ascii=False)
        self.assertIn('结构', raw)
        self.raw_asset(receipt['id'], raw)
        args = {'project_id': self.project, 'source': str(source)}
        with patch.object(self.store, 'list', wraps=self.store.list) as loads:
            self.assertEqual(self.call('import', args), receipt)
            loads.assert_called_once_with('workspace-asset')

    def test_invalid_utf8_still_fails_even_when_json1_accepts_the_row(self):
        source = self.root / 'unreadable-archive.xyz'
        source.write_bytes(b'known\n')
        args = {'project_id': self.project, 'source': str(source)}
        valid = self.call('import', args)
        invalid = encoded({**valid, 'id': 'broken-text', 'name': 'INVALID-BYTE'}).encode('ascii')
        invalid = invalid.replace(b'INVALID-BYTE', bytes([255]))
        with self.store.database_access(), self.store.db:
            if not self.store.db.execute('SELECT json_valid(CAST(? AS TEXT))', (invalid,)).fetchone()[0]:
                self.skipTest('This JSON1 build rejects malformed UTF-8 before the store can read it')
            self.store.db.execute("INSERT INTO objects VALUES ('workspace-asset', 'broken-text', CAST(? AS TEXT))",
                                  (invalid,))
        expected = self.observed(args, reference=True)
        self.assertEqual(expected[:2], ('raised', sqlite3.OperationalError.__name__))
        self.assertEqual(self.observed(args), expected)

    def test_sqlite_valid_rows_do_not_bypass_old_python_decoder_errors(self):
        source = self.root / 'python-decoder.xyz'
        source.write_bytes(b'known\n')
        args = {'project_id': self.project, 'source': str(source)}
        receipt = self.call('import', args)
        key = 'decoder-edge'
        prefix = encoded({**receipt, 'id': key})[:-1] + ', "additional": '
        digits = getattr(sys, 'get_int_max_str_digits', lambda: 0)()
        if digits:
            self.raw_asset(key, prefix + '1' * (digits + 1) + '}')
            expected = self.observed(args, reference=True)
            self.assertEqual(expected[:2], ('raised', ValueError.__name__))
            self.assertEqual(self.observed(args), expected)
            self.remove_asset(key)
            self.raw_asset(key, prefix + '1' * 641 + '}')
            try:
                sys.set_int_max_str_digits(640)
                expected = self.observed(args, reference=True)
                self.assertEqual(expected[:2], ('raised', ValueError.__name__))
                self.assertEqual(self.observed(args), expected)
            finally:
                sys.set_int_max_str_digits(digits)
                self.remove_asset(key)
        self.raw_asset(key, prefix + '[' * 160 + '0' + ']' * 160 + '}')
        with patch.object(self.store, 'list', wraps=self.store.list) as loads:
            self.assertEqual(self.call('import', args), receipt)
            self.assertTrue(any(call.args == ('workspace-asset',) for call in loads.call_args_list))
        self.remove_asset(key)
        limit = sys.getrecursionlimit()
        try:
            sys.setrecursionlimit(128)
            expected = self.observed(args, reference=True)
            with patch.object(self.store, 'list', wraps=self.store.list) as loads:
                self.assertEqual(self.observed(args), expected)
                self.assertTrue(any(call.args == ('workspace-asset',) for call in loads.call_args_list))
        finally:
            sys.setrecursionlimit(limit)
