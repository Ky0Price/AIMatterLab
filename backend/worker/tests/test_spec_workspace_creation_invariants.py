"""Named workspace creation must survive interrupted local registration."""

from concurrent.futures import ThreadPoolExecutor
from itertools import product
import json
import os
from pathlib import Path
from stat import S_IMODE
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from studio_worker.compute.service import Service
from studio_worker.transport.routes import dispatch


class WorkerInterrupted(BaseException):
    """Stop an operation at a durable boundary without unwinding its remaining steps."""


class WorkspaceCreationInvariants(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name) / 'worker'
        self.open()
        self.addCleanup(self.close)

    def open(self):
        self.service = Service(self.root, schedule=False)

    def close(self):
        self.service.close()
        self.service.store.db.close()

    def create(self, request, *, admin=True):
        return dispatch(self.service, 'POST', '/api/studio-workspace/create', request, admin)

    def test_retry_resumes_the_same_layout_and_settings_after_each_interruption(self):
        cases = product(('copy', 'link'), ('layout', 'before_project', 'after_project'))
        for index, (mode, boundary) in enumerate(cases):
            with self.subTest(mode=mode, boundary=boundary):
                request = {'id':f'workspace-recovery-{index}', 'name':f'Fixture {index}', 'asset_mode':mode}
                root = self.root / 'projects' / request['id'] / 'inputs'
                layout = root / 'assets' / 'structures'
                mkdir = Path.mkdir
                register = self.service.register_project

                def interrupt_layout(path, *args, **kwargs):
                    result = mkdir(path, *args, **kwargs)
                    if path == layout:
                        raise WorkerInterrupted
                    return result

                def interrupt_project(*args, **kwargs):
                    if boundary == 'after_project':
                        register(*args, **kwargs)
                    raise WorkerInterrupted

                interrupt = (patch.object(Path, 'mkdir', interrupt_layout) if boundary == 'layout' else
                             patch.object(self.service, 'register_project', interrupt_project))
                with interrupt, self.assertRaises(WorkerInterrupted):
                    self.create(request)
                before = layout.stat()
                self.assertEqual(self.service.store.db_exists('project', request['id']), boundary == 'after_project')
                marker = root / 'studio-workspace.json'
                if marker.is_file():
                    marker_before = marker.stat().st_mtime_ns
                # User data in that now-owned directory must survive the retry too.
                note = layout / 'user-note.txt'
                note.write_text('preserved through restart', encoding='utf-8')
                self.close()
                self.open()

                first = self.create(request)
                self.assertEqual(self.create(request), first)
                self.assertEqual((first['id'], first['name'], first['root'], first['asset_mode']),
                                 (request['id'], request['name'], str(root), mode))
                self.assertEqual(layout.stat().st_ino, before.st_ino)
                self.assertTrue(all((root / path).is_dir() for path in first['directories']))
                self.assertEqual(note.read_text(encoding='utf-8'), 'preserved through restart')
                if boundary != 'layout':
                    self.assertEqual(marker.stat().st_mtime_ns, marker_before)
                metadata = {'schema_version':1, 'name':request['name'], 'directories':first['directories'], 'asset_mode':mode}
                expected = json.dumps(metadata, ensure_ascii=False, indent=2).replace('\n', os.linesep)
                self.assertEqual(marker.read_bytes(), expected.encode('utf-8'))
                self.assertEqual(S_IMODE(marker.stat().st_mode), S_IMODE(note.stat().st_mode))
                project = self.service.store.get('project', request['id'])
                self.assertEqual((project['revision'], project['policy']['input_roots']), (0, [str(root)]))
                self.assertEqual(project['policy']['engines'], [])
                self.assertEqual(self.service.store.runs(), [])

    def test_same_workspace_identity_rejects_different_requested_settings(self):
        for mode, change in product(('copy', 'link'), ('name', 'asset_mode')):
            with self.subTest(mode=mode, change=change):
                request = {'id':f'workspace-{mode}-{change}', 'name':'Original name', 'asset_mode':mode}
                original = self.create(request)
                changed = 'Changed name' if change == 'name' else ('copy' if mode == 'link' else 'link')
                with self.assertRaises(ValueError):
                    self.create({**request, change:changed})
                self.assertEqual(self.create(request), original)

    def test_unreserved_existing_directory_cannot_be_adopted(self):
        request = {'id':'workspace-unowned', 'name':'Existing files', 'asset_mode':'copy'}
        root = self.root / 'projects' / request['id'] / 'inputs'
        root.mkdir(parents=True)
        existing = root / 'user.in'
        existing.write_bytes(b'user-owned')
        with self.assertRaises(ValueError):
            self.create(request)
        self.assertEqual(list(root.iterdir()), [existing])
        self.assertEqual(existing.read_bytes(), b'user-owned')
        self.assertFalse(self.service.store.db_exists('project', request['id']))

    def test_resume_rejects_modified_creation_ownership_and_metadata(self):
        for change in ('directory', 'marker', 'layout_link', 'settings'):
            if change == 'layout_link' and os.name != 'posix':
                continue
            with self.subTest(change=change):
                request = {'id':f'workspace-changed-{change}', 'name':'Original', 'asset_mode':'copy'}
                root = self.root / 'projects' / request['id'] / 'inputs'
                with patch.object(self.service, 'register_project', side_effect=WorkerInterrupted):
                    with self.assertRaises(WorkerInterrupted):
                        self.create(request)
                replay = request
                if change == 'directory':
                    root.rename(root.with_name('original-inputs'))
                    root.mkdir()
                    protected = root / 'untouched.txt'
                elif change == 'layout_link':
                    folder = root / 'reports'
                    foreign = self.root / 'external'
                    foreign.mkdir()
                    folder.rmdir()
                    folder.symlink_to(foreign, target_is_directory=True)
                    protected = foreign / 'untouched.txt'
                elif change == 'marker':
                    protected = root / 'studio-workspace.json'
                else:
                    protected = root / 'untouched.txt'
                    replay = {**request, 'asset_mode':'link'}
                protected.write_bytes(b'user content')
                self.close()
                self.open()
                with self.assertRaises(ValueError):
                    self.create(replay)
                self.assertEqual(protected.read_bytes(), b'user content')
                self.assertFalse(self.service.store.db_exists('project', request['id']))
                if change == 'settings':
                    self.assertEqual(self.create(request)['asset_mode'], 'copy')

    def test_concurrent_exact_requests_return_one_workspace(self):
        request = {'id':'workspace-parallel', 'name':'Concurrent', 'asset_mode':'copy'}
        with self.assertRaises(PermissionError):
            self.create(request, admin=False)
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(lambda _: self.create(request), range(8)))
        self.assertTrue(all(result == results[0] for result in results))
        projects = self.service.store.list('project')
        self.assertEqual([(row['id'], row['revision']) for row in projects], [(request['id'], 0)])
