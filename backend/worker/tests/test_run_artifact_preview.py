"""Image previews derive their payload and metadata from one bounded read."""
import base64
from contextlib import contextmanager
from itertools import product
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

from studio_worker.compute.service import Service
from studio_worker.transport.routes import dispatch


IMAGE_LIMIT = 4 * 1024 * 1024


class RunArtifactPreview(unittest.TestCase):
    def test_image_limit_and_size_follow_the_returned_bytes_during_publication(self):
        temporary = tempfile.TemporaryDirectory(prefix='aimlab-preview-')
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name).resolve()
        source = root / 'run.py'
        source.write_text('# preview fixture, never executed\n', encoding='utf-8')
        service = Service(root / 'worker', schedule=False)
        self.addCleanup(service.store.db.close)
        self.addCleanup(service.close)
        environment = service.register_environment({'name': 'Preview fixture', 'executables': {'python': sys.executable}})
        project = service.register_project({'name': 'Preview fixture', 'policy': {
            'input_roots': [str(root)], 'environments': [environment['id']],
        }})
        run = dispatch(service, 'POST', '/api/runs/prepare', {'spec': {
            'project_id': project['id'], 'environment_id': environment['id'], 'idempotency_key': 'preview-fixture',
            'gpu': 0, 'max_seconds': 10, 'engine': 'pydyn.md', 'inputs': {'run.py': str(source)},
        }}, True)
        results = Path(run['directory']) / 'results'
        original_open = Path.open

        for suffix, when, later_size in product(
            ('png', 'jpg', 'jpeg', 'webp'), ('before_open', 'before_read', 'after_close'),
            (16, 64, IMAGE_LIMIT, IMAGE_LIMIT + 1)
        ):
            with self.subTest(suffix=suffix, when=when, later_size=later_size):
                image = results / ('figure.' + suffix)
                original_bytes, later_bytes = b'o' * 16, b'n' * later_size
                image.write_bytes(original_bytes)
                new_image = results / 'publication.tmp'
                new_image.write_bytes(later_bytes)
                requested_read_sizes = []

                @contextmanager
                def observe(*args, **kwargs):
                    if when == 'before_open':
                        new_image.replace(image)
                    with original_open(image, *args, **kwargs) as stream:
                        actual_read = stream.read

                        def recorded_read(size=-1):
                            requested_read_sizes.append(size)
                            if when == 'before_read':
                                # An output writer can grow the already open result.
                                with original_open(image, 'wb') as producer:
                                    producer.write(later_bytes)
                            return actual_read(size)

                        with patch.object(stream, 'read', side_effect=recorded_read):
                            yield stream
                    if when == 'after_close':
                        new_image.replace(image)

                def intercept(path, *args, **kwargs):
                    return observe(*args, **kwargs) if path == image else original_open(path, *args, **kwargs)

                with patch.object(Path, 'open', intercept):
                    arguments = {'run_id': run['id'], 'name': image.name}
                    if when != 'after_close' and later_size > IMAGE_LIMIT:
                        with self.assertRaisesRegex(ValueError, 'Image preview limit is 4 MiB'):
                            dispatch(service, 'POST', '/api/run/file', arguments, True)
                    else:
                        response = dispatch(service, 'POST', '/api/run/file', arguments, True)
                        prefix, encoded = response['image'].split(',', 1)
                        expected = original_bytes if when == 'after_close' else later_bytes
                        self.assertEqual((response['name'], response['size']), (image.name, len(expected)))
                        self.assertEqual(prefix, f'data:image/{"jpeg" if suffix == "jpg" else suffix};base64')
                        self.assertTrue(base64.b64decode(encoded, validate=True) == expected)
                    self.assertTrue(all(0 <= size <= IMAGE_LIMIT + 1 for size in requested_read_sizes), requested_read_sizes)
