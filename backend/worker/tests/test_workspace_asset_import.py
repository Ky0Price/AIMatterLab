"""Named workspace links preserve project edits and allow a fresh retry."""
from concurrent.futures import ThreadPoolExecutor
from itertools import product
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

from studio_worker.compute.service import Service
from studio_worker.infrastructure.store import Store
from studio_worker.transport.routes import dispatch
from studio_worker.workspace import workspace_layout


class WorkspaceAssetImport(unittest.TestCase):
    def test_link_import_can_retry_after_the_project_revision_changes(self):
        temporary = tempfile.TemporaryDirectory(prefix='aimlab-asset-import-')
        self.addCleanup(temporary.cleanup)
        base = Path(temporary.name).resolve()
        probe_source, probe_link = base / 'source', base / 'link'
        probe_source.touch()
        try:
            probe_link.symlink_to(probe_source)
        except OSError as error:
            self.skipTest(f'This account cannot create the supported asset link: {error}')
        service = Service(base / 'worker', schedule=False)
        self.addCleanup(service.store.db.close)
        self.addCleanup(service.close)
        observer = Store(service.root)
        self.addCleanup(observer.db.close)
        original_digest = workspace_layout.digest

        def call(action, data):
            return dispatch(service, 'POST', '/api/studio-workspace/' + action, data, True)

        cases = product(('desktop', 'independent_connection'), ('structure', 'model'),
                        ('same_project', 'other_project', 'unchanged'))
        other = call('create', {'id': 'workspace-other', 'name': 'Other workspace', 'asset_mode': 'link'})
        for index, (writer, role, edit) in enumerate(cases):
            with self.subTest(writer=writer, role=role, edit=edit):
                workspace = call('create', {'id': f'workspace-{index}', 'name': 'Workspace', 'asset_mode': 'link'})
                source = base / f'asset-{index}.dat'
                content = f'fixture asset {index}\n'.encode()
                source.write_bytes(content)
                request = {'project_id': workspace['id'], 'source': str(source), 'mode': 'link', 'role': role}
                folder = Path(workspace['root']) / ('assets/structures' if role == 'structure' else 'assets/models')
                published, continue_import = threading.Event(), threading.Event()

                def pause_after_publication(path):
                    if path.parent == folder:
                        self.assertTrue(path.is_symlink())
                        published.set()
                        if not continue_import.wait(5):
                            raise TimeoutError('fixture did not release asset import')
                    return original_digest(path)

                with patch.object(workspace_layout, 'digest', side_effect=pause_after_publication), ThreadPoolExecutor(max_workers=1) as pool:
                    pending = pool.submit(call, 'import', request)
                    try:
                        self.assertTrue(published.wait(5))
                        if edit != 'unchanged':
                            identifier = workspace['id'] if edit == 'same_project' else other['id']
                            previous = observer.get('project', identifier)
                            modified = {**previous, 'policy': {**previous['policy'],
                                        'max_seconds': previous['policy']['max_seconds'] - 1}}
                            if writer == 'desktop':
                                dispatch(service, 'POST', '/api/projects', modified, True)
                            else:
                                observer.put('project', modified)
                            self.assertEqual(observer.get('project', identifier)['revision'], previous['revision'] + 1)
                    finally:
                        continue_import.set()
                    if edit == 'same_project':
                        with self.assertRaisesRegex(ValueError, 'project_edit_conflict'):
                            pending.result(timeout=5)
                    else:
                        first = pending.result(timeout=5)

                if edit == 'same_project':
                    self.assertEqual(call('read', {'project_id': workspace['id']})['assets'], [])
                    saved_policy = observer.get('project', workspace['id'])['policy']
                    self.assertNotIn(str(source), saved_policy['input_roots'])
                    self.assertEqual(saved_policy['max_seconds'], modified['policy']['max_seconds'])
                    first = call('import', request)

                self.assertEqual(call('import', request), first)
                self.assertEqual(call('read', {'project_id': workspace['id']})['assets'], [first])
                self.assertEqual([(item, item.read_bytes()) for item in folder.iterdir()], [(Path(first['path']), content)])
                self.assertEqual(Path(first['path']).resolve(), source)
                self.assertEqual(source.read_bytes(), content)
                saved_policy = observer.get('project', workspace['id'])['policy']
                self.assertEqual(saved_policy['input_roots'].count(str(source)), 1)
                if edit == 'same_project':
                    self.assertEqual(saved_policy['max_seconds'], modified['policy']['max_seconds'])
