"""Generated properties of the selected workspace receipt from the real route."""
from pathlib import Path
from random import Random
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from studio_worker.compute.service import Service
from studio_worker.transport.routes import dispatch


class WorkspaceAssetRead(unittest.TestCase):
    selected = {'id': 'workspace-selected', 'name': '科学工作区', 'asset_mode': 'copy'}
    other = {'id': 'workspace-selected-peer', 'name': 'Other workspace', 'asset_mode': 'copy'}
    order_fields = {'status': 'status', 'source': 'sourceId', 'schedule': 'scheduleId'}

    def setUp(self):
        temporary = TemporaryDirectory(prefix='aimlab-asset-view-')
        self.addCleanup(temporary.cleanup)
        self.service = Service(Path(temporary.name).resolve(), schedule=False)
        self.addCleanup(self.service.store.db.close)
        self.addCleanup(self.service.close)
        self.store = self.service.store
        for settings in (self.selected, self.other):
            self.call('create', settings)

    def call(self, action, data, admin=True):
        return dispatch(self.service, 'POST', '/api/studio-workspace/' + action, data, admin)

    def asset(self, identifier, owner, **extra):
        return {'id': identifier, 'project_id': owner, 'path': '/workspace/asset-结构.xyz',
                'sha256': 'a'*64, 'name': '原料-𠮷.xyz', 'mode': 'copy', **extra}

    def reset(self, active_order):
        with self.store.database_access(), self.store.db:
            self.store.db.execute("DELETE FROM objects WHERE kind='workspace-asset'")
            for name, field in self.order_fields.items():
                self.store.db.execute(f"DROP INDEX IF EXISTS idx_objects_kind_{name}")
                if name == active_order:
                    self.store.db.execute(f"CREATE INDEX idx_objects_kind_{name}"
                                          f" ON objects(kind, json_extract(data, '$.{field}'))")

    def original(self):
        with patch.object(self.store, 'indexed_workspace_assets', return_value=None):
            return self.call('read', {'project_id': self.selected['id']})

    def test_generated_selected_views_preserve_alternate_keys_row_order_and_full_receipts(self):
        rng = Random(90244161)
        self.assertTrue(self.store._workspace_asset_indexes)
        sort_values = [None, None, False, True, -9, 2, 7.5, '', '10', '2', '中', ['array'], {'sort': 1}]
        for name in self.order_fields:
            for case in range(12):
                self.reset(name)
                assets = []
                for identity in rng.sample(range(24), 24):
                    owner = (rng.choice((self.selected['id'], self.other['id']))
                             if case else self.other['id'])
                    ordering = {field: rng.choice(sort_values) for field in self.order_fields.values()}
                    assets.append(('workspace-asset', self.asset(f'asset-{identity:03d}', owner, **ordering)))
                self.store.put_many(assets)
                selected = {'project_id': self.selected['id']}
                with self.subTest(index=name, case=case):
                    expected = self.original()
                    self.assertEqual(expected['assets'],
                                     [asset for asset in self.store.list('workspace-asset')
                                      if asset['project_id'] == self.selected['id']])
                    before = self.store.db.total_changes
                    with patch.object(self.store, 'list', wraps=self.store.list) as scans:
                        self.assertEqual(self.call('read', selected), expected)
                        self.assertEqual(self.call('create', self.selected), expected)
                        self.assertFalse(any(call.args == ('workspace-asset',) for call in scans.call_args_list))
                    with patch.object(self.store, 'list', wraps=self.store.list) as scans:
                        all_workspaces = self.call('read', {})
                        self.assertIn(expected, all_workspaces)
                        self.assertEqual(sum(call.args == ('workspace-asset',) for call in scans.call_args_list), 1)
                    with self.assertRaises(PermissionError):
                        self.call('read', selected, admin=False)
                    self.assertEqual(self.store.db.total_changes, before)

    def test_altered_or_unavailable_ordering_index_preserves_the_old_route(self):
        self.reset(None)
        owner = self.selected['id']
        self.store.put_many([('workspace-asset', self.asset(name, owner, custom=rank))
                             for rank, name in enumerate(('z-last', 'b-middle', 'a-first'))])
        with patch.object(self.store, 'list', wraps=self.store.list) as scans:
            expected = self.call('read', {'project_id': owner})
            scans.assert_called_once_with('workspace-asset')
        self.assertEqual(expected, self.original())
        with self.store.database_access(), self.store.db:
            self.store.db.execute("""CREATE INDEX idx_objects_kind_status
                ON objects(kind, json_extract(data, '$.custom') DESC)""")
        expected = self.original()
        with patch.object(self.store, 'list', wraps=self.store.list) as scans:
            self.assertEqual(self.call('read', {'project_id': owner}), expected)
            scans.assert_called_once_with('workspace-asset')

    def test_reverse_scan_option_preserves_the_observed_order(self):
        self.reset('schedule')
        owner = self.selected['id']
        names = ('asset-a', 'asset-b', 'asset-c', 'asset-d')
        self.store.put_many([('workspace-asset', self.asset(name, owner)) for name in names])
        for setting, order in (('OFF', names), ('ON', names[::-1])):
            with self.subTest(setting=setting):
                self.store.db.execute('PRAGMA reverse_unordered_selects=' + setting)
                expected = self.original()
                self.assertEqual([asset['id'] for asset in expected['assets']], list(order))
                with patch.object(self.store, 'list', wraps=self.store.list) as scans:
                    self.assertEqual(self.call('read', {'project_id': owner}), expected)
                    self.assertEqual(scans.call_count, int(setting == 'ON'))

    def test_unrelated_old_records_preserve_scan_errors_and_optional_index_fallback(self):
        owner = self.selected['id']
        self.store.put('workspace-asset', self.asset('own', owner))
        self.store.put('workspace-asset', {'id': 'missing-owner', 'path': '/workspace/old.xyz'})
        with self.assertRaises(KeyError) as original:
            self.original()
        with self.assertRaises(KeyError) as candidate:
            self.call('read', {'project_id': owner})
        self.assertEqual(candidate.exception.args, original.exception.args)
        with self.store.database_access(), self.store.db:
            self.store.db.execute("DELETE FROM objects WHERE kind='workspace-asset' AND id='missing-owner'")
            self.store.db.execute('DROP INDEX idx_workspace_asset_path')
        expected = self.original()
        with patch.object(self.store, 'list', wraps=self.store.list) as scans:
            self.assertEqual(self.call('read', {'project_id': owner}), expected)
            scans.assert_called_once_with('workspace-asset')
