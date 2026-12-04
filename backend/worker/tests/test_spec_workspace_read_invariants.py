"""Compare project input metadata and pages after ordinary atomic editor saves."""
import builtins
from contextlib import ExitStack, contextmanager
from hashlib import sha256
from itertools import product
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from studio_worker.server import dispatch, mcp_tool_call
from studio_worker.service import Service


PAGE = 256 * 1024


class WorkspaceReadInvariants(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.service = Service(Path(temporary.name) / 'worker', schedule=False)
        self.addCleanup(self.service.store.db.close)
        self.addCleanup(self.service.close)
        self.root = self.service.root / 'projects' / 'owned' / 'inputs'
        self.root.mkdir(parents=True)
        self.service.register_project({'id': 'owned', 'name': 'Input fixture', 'policy': {'input_roots': [str(self.root)]}})

    def read(self, name, offset, admin):
        arguments = {'project_id': 'owned', 'name': name, 'offset': offset}
        if admin or os.name != 'posix':
            return dispatch(self.service, 'POST', '/api/workspace/read', arguments, admin)
        reply = mcp_tool_call(self.service, {'name': 'read_project_input', 'arguments': arguments})
        value = json.loads(reply['content'][0]['text'])
        if reply.get('isError'):
            raise ValueError(value['message'])
        return value

    @contextmanager
    def independent_save(self, target, initial, edited, when):
        staged = target.with_suffix('.next')
        restored = target.with_suffix('.original')
        target.write_bytes(initial)
        staged.write_bytes(edited)
        restored.write_bytes(initial)
        reads = 0

        @contextmanager
        def restore_after(stream):
            try:
                with stream as opened:
                    yield opened
            finally:
                os.replace(restored, target)

        def interrupt(open_file):
            def read_file(file, mode='r', *args, **options):
                nonlocal reads
                if isinstance(file, (str, os.PathLike)) and Path(file) == target and mode == 'rb':
                    reads += 1
                    switch = (when in ('before_first_open', 'first_descriptor') and reads == 1
                              or when == 'second_descriptor' and reads == 2)
                    if switch:
                        os.replace(staged, target)
                        stream = open_file(file, mode, *args, **options)
                        return stream if when == 'before_first_open' else restore_after(stream)
                return open_file(file, mode, *args, **options)
            return read_file

        with ExitStack() as patches:
            patches.enter_context(patch.object(Path, 'open', interrupt(Path.open)))
            patches.enter_context(patch.object(builtins, 'open', interrupt(builtins.open)))
            yield

    def test_project_page_text_and_digest_identify_one_file_version(self):
        schedules = ('unchanged', 'before_first_open', 'second_descriptor')
        for index, (admin, when, offset, nul) in enumerate(product((False, True), schedules, (0, 1024**2 - 9), (False, True))):
            with self.subTest(admin=admin, when=when, offset=offset, edited_binary=nul):
                target = self.root / f'input-{index}.txt'
                prefix = b'p' * offset
                tail = b't' * PAGE if offset else b''
                initial = prefix + '温度: 原始\n'.encode('utf-8') + tail
                edited = prefix + (b'\x00' if nul else '温度: 更新后的值\n'.encode('utf-8')) + tail
                with self.independent_save(target, initial, edited, when):
                    result = self.read(target.name, offset, admin)
                expected = edited if when == 'before_first_open' else initial
                page = expected[offset:offset + PAGE]
                self.assertEqual(result['sha256'], sha256(expected).hexdigest())
                self.assertEqual(result['size'], len(expected))
                self.assertEqual(result['binary'], b'\x00' in page)
                if b'\x00' in page:
                    self.assertIsNone(result['text'])
                else:
                    self.assertEqual(sha256(result['text'].encode('utf-8')).digest(), sha256(page).digest())
                    self.assertEqual(result['offset'], offset + len(page))
                    self.assertEqual(result['truncated'], offset + len(page) < len(expected))

    def test_changed_descriptor_is_rejected_and_a_clean_retry_reads_current_metadata(self):
        for index, (admin, extension) in enumerate(product((False, True), ('txt', 'checkpoint'))):
            with self.subTest(admin=admin, extension=extension):
                target = self.root / f'read-retry-{index}.{extension}'
                initial, edited = b'original input\n', b'independent save of a different length\n'
                with self.independent_save(target, initial, edited, 'first_descriptor'):
                    with self.assertRaisesRegex(ValueError, 'changed (during read|while creating its hash snapshot)'):
                        self.read(str(target), 0, admin)
                result = self.read(str(target), 0, admin)
                self.assertEqual((result['sha256'], result['size']), (sha256(initial).hexdigest(), len(initial)))
                if extension == 'checkpoint':
                    self.assertIsNone(result['text'])
                    self.assertTrue(result['binary'])
                else:
                    self.assertEqual(result['text'], initial.decode())

    def test_workspace_text_preserves_native_seek_behavior_far_past_end(self):
        target = self.root / 'offset.txt'
        target.write_bytes(b'input\n')
        metadata = self.root / 'model.checkpoint'
        metadata.write_bytes(target.read_bytes())
        for offset in (32, 1 << 40, (1 << 63) - 1, 1 << 63, 1 << 80):
            with self.subTest(offset=offset):
                with target.open('rb') as stream:
                    try:
                        stream.seek(offset)
                        stream.read(PAGE)
                    except (OSError, OverflowError, ValueError) as error:
                        expected_error = type(error)
                    else:
                        expected_error = None
                if expected_error is None:
                    result = self.read(target.name, offset, admin=True)
                    self.assertEqual((result['text'], result['offset'], result['truncated']), ('', offset, False))
                else:
                    with self.assertRaises(expected_error):
                        self.read(target.name, offset, admin=True)
                result = self.read(metadata.name, offset, admin=True)
                self.assertEqual((result['binary'], result['text']), (True, None))
