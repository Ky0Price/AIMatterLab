"""Exercise the normal desktop upload route on an isolated SQLite store and filesystem."""

import base64
import hashlib
from itertools import product
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from studio_worker.compute.service import Service
from studio_worker.transport.routes import dispatch
from studio_worker.workspace import input_upload


class WorkerInterrupted(BaseException):
    """Interrupt after a filesystem operation without running its Python successor."""


@unittest.skipUnless(os.name == 'posix', 'Uses the POSIX worker upload entry point')
class WorkspaceUploadInvariants(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.open()
        self.addCleanup(self.close)
        self.input_root = self.service.root / 'projects' / 'owned' / 'inputs'
        self.input_root.mkdir(parents=True)
        self.service.register_project({'id':'owned', 'name':'Owned fixture',
                                       'policy':{'input_roots':[str(self.input_root)]}})

    def open(self):
        self.service = Service(self.root / 'worker', schedule=False)

    def close(self):
        self.service.close()
        self.service.store.db.close()

    def upload(self, action, metadata, *, admin=True, **options):
        return dispatch(self.service, 'POST', '/api/studio-workspace/upload-input',
                        {'action':action, **metadata, **options}, admin)

    def fixture(self, index, data):
        name = f'fixture-{index}.xyz'
        sha = hashlib.sha256(data).hexdigest()
        key = hashlib.sha256((name + '\0' + sha).encode()).hexdigest()
        metadata = {'project_id':'owned', 'size':len(data), 'sha256':sha, 'name':name}
        asset = 'upload-owned-' + key
        staged = self.input_root.parent / ('.input-upload-' + key)
        final = self.input_root / ('import-' + key) / name
        return metadata, asset, staged, final

    def stage(self, metadata, data):
        self.assertEqual(self.upload('status', metadata), {'offset':0})
        for offset in range(0, len(data), 3):
            block = data[offset:offset+3]
            expected = {'offset':offset + len(block)}
            options = {'offset':offset, 'chunk':base64.b64encode(block).decode()}
            self.assertEqual(self.upload('chunk', metadata, **options), expected)
            self.assertEqual(self.upload('chunk', metadata, **options), expected)

    def test_interrupting_publication_recovers_the_same_content_and_asset(self):
        cases = product(('before_link', 'after_link', 'before_registration'), ('status', 'finish', 'chunk'),
                        (b'', b'\x00\xff\n1234', '结构 😀'.encode()))
        executed = 0
        for index, (boundary, first_action, data) in enumerate(cases):
            if first_action == 'chunk' and not data:
                continue
            with self.subTest(boundary=boundary, first_action=first_action, size=len(data)):
                executed += 1
                metadata, asset, staged, final = self.fixture(index, data)
                self.stage(metadata, data)
                link = os.link

                def interrupted_link(*args, **kwargs):
                    if boundary == 'after_link':
                        link(*args, **kwargs)
                    raise WorkerInterrupted

                if boundary == 'before_registration':
                    interrupt = patch.object(self.service.store, 'put', side_effect=WorkerInterrupted)
                else:
                    interrupt = patch('studio_worker.workspace.input_upload.os.link', side_effect=interrupted_link)
                with interrupt, self.assertRaises(WorkerInterrupted):
                    self.upload('finish', metadata)

                self.assertFalse(self.service.store.db_exists('artifact', asset))
                self.assertEqual(staged.exists(), boundary != 'before_registration')
                self.assertEqual(final.exists(), boundary != 'before_link')
                if boundary == 'after_link':
                    self.assertTrue(staged.samefile(final))
                    self.assertEqual(final.stat().st_nlink, 2)
                inode = (final if final.exists() else staged).stat().st_ino

                self.close()
                self.open()
                with self.assertRaises(PermissionError):
                    self.upload(first_action, metadata, admin=False)
                options = {}
                if first_action == 'chunk':
                    offset = ((len(data) - 1) // 3) * 3
                    options = {'offset':offset, 'chunk':base64.b64encode(data[offset:]).decode()}
                resumed = self.upload(first_action, metadata, **options)
                self.assertEqual(resumed['offset'], len(data))
                complete = self.upload('finish', metadata)
                self.assertEqual((complete['asset_id'], complete['sha256'], complete['path']),
                                 (asset, metadata['sha256'], str(final)))
                self.assertEqual(self.upload('status', metadata), complete)
                self.assertEqual(final.read_bytes(), data)
                self.assertEqual((final.stat().st_ino, final.stat().st_nlink), (inode, 1))
                self.assertFalse(staged.exists())
                record = self.service.store.get('artifact', asset)
                self.assertEqual((record['path'], record['sha256'], record['project_id'], record['size']),
                                 (str(final), metadata['sha256'], 'owned', len(data)))
        self.assertEqual(executed, 24)

    def test_recovery_requires_the_exact_verified_pair_of_names(self):
        for index, layout in enumerate(('foreign_link', 'different_staging_inode', 'third_link', 'changed_bytes')):
            with self.subTest(layout=layout):
                metadata, asset, staged, final = self.fixture(index, b'original')
                other = self.root / f'external-{index}'
                final.parent.mkdir()
                if layout in ('foreign_link', 'different_staging_inode'):
                    other.write_bytes(b'original')
                    os.link(other, final)
                    if layout == 'different_staging_inode':
                        staged.write_bytes(b'original')
                else:
                    staged.write_bytes(b'original')
                    os.link(staged, final)
                    if layout == 'third_link':
                        os.link(staged, other)
                    else:
                        final.write_bytes(b'replaced')
                paths = [path for path in (final, staged, other) if path.exists()]
                before = {path:(path.stat().st_ino, path.stat().st_nlink, path.read_bytes()) for path in paths}
                for action in ('status', 'finish'):
                    with self.assertRaises(ValueError):
                        self.upload(action, metadata)
                self.assertFalse(self.service.store.db_exists('artifact', asset))
                self.assertEqual({path:(path.stat().st_ino, path.stat().st_nlink, path.read_bytes()) for path in paths}, before)

    def test_recovery_checks_names_and_file_identity_again_before_removing_staging(self):
        for index, changed in enumerate(('staging', 'destination', 'content'), start=100):
            with self.subTest(changed=changed):
                metadata, asset, staged, final = self.fixture(index, b'original')
                staged.write_bytes(b'original')
                final.parent.mkdir()
                os.link(staged, final)
                verify = input_upload._verify
                seen = []

                def verify_then_replace(*args, **kwargs):
                    state = verify(*args, **kwargs)
                    target = final if changed == 'destination' else staged
                    if changed != 'content':
                        target.unlink()
                    target.write_bytes(b'replaced')
                    seen.append(target)
                    return state

                with patch.object(input_upload, '_verify', verify_then_replace), self.assertRaises(ValueError):
                    self.upload('status', metadata)
                self.assertEqual(len(seen), 1)
                self.assertFalse(self.service.store.db_exists('artifact', asset))
                self.assertEqual(staged.read_bytes(), b'original' if changed == 'destination' else b'replaced')
                self.assertEqual(final.read_bytes(), b'original' if changed == 'staging' else b'replaced')
