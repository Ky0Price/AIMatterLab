"""Verify draft input adoption through the worker's desktop deployment route."""

from concurrent.futures import ThreadPoolExecutor
import hashlib
from itertools import product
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


class AuthoringAdoptionInvariants(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.open()
        self.addCleanup(self.close)
        self.inputs = {}
        for project in ('draft', 'compute', 'other'):
            root = self.service.root / 'projects' / project / 'inputs'
            root.mkdir(parents=True)
            self.service.register_project({'id':project, 'name':project, 'policy':{'input_roots':[str(root)]}})
            self.inputs[project] = root

    def open(self):
        self.service = Service(self.root / 'worker', schedule=False)

    def close(self):
        self.service.close()
        self.service.store.db.close()

    def adopt(self, source, *, admin=True, target_project='compute'):
        data = {'source_project_id':'draft', 'target_project_id':target_project, 'paths':[str(source)]}
        return dispatch(self.service, 'POST', '/api/authoring/adopt', data, admin)['paths'][str(source)]

    def test_restarts_and_repeated_adoption_never_overwrite_a_reviewed_input(self):
        cases = product((b'', b'\x00\xffraw', '# 结构 😀\n'.encode()), ('exact', 'destination_edit', 'source_edit'))
        for index, (data, change) in enumerate(cases):
            with self.subTest(size=len(data), change=change):
                src = self.inputs['draft'] / f'fixture-{index}.in'
                src.write_bytes(data)
                path = Path(self.adopt(src))
                digest = hashlib.sha256(data).hexdigest()
                self.assertEqual(path, self.inputs['compute'] / ('adopt-' + digest[:24]) / src.name)
                self.assertEqual(path.read_bytes(), data)
                peer = path.parent / 'creation-mode-probe'
                peer.write_bytes(b'')
                self.assertEqual(S_IMODE(path.stat().st_mode), S_IMODE(peer.stat().st_mode))
                peer.unlink()
                # An older timestamp makes even a same-byte rewrite observable.
                os.utime(path, ns=(1_000_000_000, 1_000_000_000))
                initial = path.stat()
                self.close()
                self.open()

                if change == 'destination_edit':
                    user_copy = data + b'\n# preserved target edits'
                    path.write_bytes(user_copy)
                    try:
                        with self.assertRaises(ValueError):
                            self.adopt(src)
                    finally:
                        self.assertEqual(path.read_bytes(), user_copy)
                elif change == 'source_edit':
                    updated = data + b'\n# new source revision'
                    src.write_bytes(updated)
                    new_path = Path(self.adopt(src))
                    self.assertNotEqual(new_path, path)
                    self.assertEqual(new_path.read_bytes(), updated)
                    self.assertEqual(path.read_bytes(), data)
                else:
                    self.assertEqual(self.adopt(src), str(path))
                    self.assertEqual(path.read_bytes(), data)
                    self.assertEqual((path.stat().st_ino, path.stat().st_mtime_ns),
                                     (initial.st_ino, initial.st_mtime_ns))

    @unittest.skipUnless(os.name == 'posix', 'Uses native symbolic links in a temporary workspace')
    def test_existing_destination_links_do_not_redirect_the_copy(self):
        for index, location in enumerate(('file', 'directory')):
            with self.subTest(location=location):
                src = self.inputs['draft'] / f'linked-{index}.in'
                src.write_bytes(f'original-{index}'.encode())
                folder = self.inputs['compute'] / ('adopt-' + hashlib.sha256(src.read_bytes()).hexdigest()[:24])
                foreign = self.inputs['other'] / (f'linked-output-{index}' if location == 'file' else src.name)
                foreign.write_bytes(b'other project input')
                if location == 'file':
                    folder.mkdir()
                    (folder / src.name).symlink_to(foreign)
                else:
                    folder.symlink_to(foreign.parent, target_is_directory=True)
                try:
                    with self.assertRaises(ValueError):
                        self.adopt(src)
                finally:
                    self.assertEqual(foreign.read_bytes(), b'other project input')

    def test_concurrent_retries_and_nonadmin_follow_the_same_input_scope(self):
        src = self.inputs['draft'] / 'parallel.in'
        src.write_bytes(b'one complete scientific input')
        with self.assertRaises(PermissionError):
            self.adopt(src, admin=False)
        self.assertFalse(list(self.inputs['compute'].iterdir()))
        with ThreadPoolExecutor(max_workers=4) as pool:
            copies = list(pool.map(lambda _: self.adopt(src), range(8)))
        self.assertEqual(len(set(copies)), 1)
        target = Path(copies[0])
        self.assertEqual(target.read_bytes(), src.read_bytes())
        self.assertEqual(list(target.parent.iterdir()), [target])
        unowned = self.root / 'reference.in'
        unowned.write_bytes(b'An independent referenced file')
        self.assertEqual(self.adopt(unowned), str(unowned))
        self.assertEqual(unowned.read_bytes(), b'An independent referenced file')

    def test_concurrent_destination_writer_keeps_its_file(self):
        src = self.inputs['draft'] / 'peer.in'
        src.write_bytes(b'original source')
        destination = self.inputs['compute'] / ('adopt-' + hashlib.sha256(src.read_bytes()).hexdigest()[:24]) / src.name
        peer_data = b'a file created independently during adoption'
        publish = 'rename' if os.name == 'nt' else 'link'
        real_publish = getattr(os, publish)

        def peer_wins(*args, **options):
            with destination.open('xb') as peer:
                peer.write(peer_data)
            return real_publish(*args, **options)

        with patch.object(os, publish, side_effect=peer_wins), self.assertRaises(ValueError):
            self.adopt(src)
        self.assertEqual(destination.read_bytes(), peer_data)
        self.assertEqual(list(destination.parent.iterdir()), [destination])
