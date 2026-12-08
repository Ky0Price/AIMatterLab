"""Stable snapshot observation on real files; never launch the executable."""
import hashlib
import os
from pathlib import Path
import sys
import tempfile
import unittest
from contextlib import contextmanager
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from studio_worker.infrastructure.util import stable_file_snapshot


class StableFileSnapshot(unittest.TestCase):
    def test_actual_python_executable_identity_and_bytes(self):
        executable = Path(sys.executable).resolve(strict=True)
        expected = executable.read_bytes()
        result, observed = stable_file_snapshot(executable, include_bytes=True)
        self.assertEqual(observed, expected)
        self.assertEqual(result, {
            'size': len(expected), 'sha256': hashlib.sha256(expected).hexdigest(),
            'mtime_ns': executable.stat().st_mtime_ns, 'hash_status': 'snapshot',
        })

    def test_same_size_content_edit_during_observation_is_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / 'input.bin'
            target.write_bytes(b'old file')
            initial = target.stat()
            open_file = Path.open

            @contextmanager
            def interrupt(path, mode):
                with open_file(path, mode) as stream:
                    class ObservedStream:
                        fileno = stream.fileno

                        def read(self, size):
                            block = stream.read(size)
                            if block:
                                with open_file(target, 'r+b') as edit:
                                    edit.write(b'new file')
                                # Avoid relying on the filesystem clock's resolution.
                                os.utime(target, ns=(initial.st_atime_ns, initial.st_mtime_ns - 2_000_000_000))
                            return block

                    yield ObservedStream()

            with patch.object(Path, 'open', interrupt):
                with self.assertRaisesRegex(ValueError, 'changed while creating its hash snapshot'):
                    stable_file_snapshot(target)
            self.assertEqual(target.read_bytes(), b'new file')
            self.assertEqual(stable_file_snapshot(target)['sha256'], hashlib.sha256(b'new file').hexdigest())

    def test_same_size_and_write_time_replacement_is_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / 'input.bin'
            staged = Path(folder) / 'next.bin'
            target.write_bytes(b'original')
            staged.write_bytes(b'replaced')
            initial = target.stat()
            os.utime(staged, ns=(initial.st_atime_ns, initial.st_mtime_ns))
            self.assertEqual((staged.stat().st_size, staged.stat().st_mtime_ns), (initial.st_size, initial.st_mtime_ns))
            self.assertFalse(target.samefile(staged))
            open_file = Path.open

            @contextmanager
            def interrupt(path, mode):
                with open_file(path, mode) as stream:
                    yield stream
                # Windows normally denies replacement until the reader has closed.
                os.replace(staged, target)

            with patch.object(Path, 'open', interrupt):
                with self.assertRaisesRegex(ValueError, 'changed while creating its hash snapshot'):
                    stable_file_snapshot(target)
            self.assertEqual(target.read_bytes(), b'replaced')
            self.assertEqual(stable_file_snapshot(target)['sha256'], hashlib.sha256(b'replaced').hexdigest())


if __name__ == '__main__':
    unittest.main()
