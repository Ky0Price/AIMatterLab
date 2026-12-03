"""Normal project input writes against an independent same-name file creation."""
from contextlib import ExitStack
from hashlib import sha256
from itertools import product
import json
import os
from pathlib import Path
import stat
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from studio_worker.server import dispatch, mcp_tool_call
from studio_worker.service import Service


class WorkspaceWriteInvariants(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.service = Service(Path(temporary.name) / "worker", schedule=False)
        self.addCleanup(self.service.store.db.close)
        self.addCleanup(self.service.close)
        self.root = self.service.root / "projects" / "owned" / "inputs"
        self.root.mkdir(parents=True)
        self.service.register_project({"id": "owned", "name": "Input fixture", "policy": {"input_roots": [str(self.root)]}})

    def write(self, args, admin):
        if admin or os.name != 'posix':
            return dispatch(self.service, "POST", "/api/workspace/write", args, admin)
        response = mcp_tool_call(self.service, {"name": "write_project_input", "arguments": args})
        value = json.loads(response["content"][0]["text"])
        if response.get("isError"):
            raise ValueError(value["message"])
        return value

    def test_first_write_preserves_independently_published_bytes_and_receipt(self):
        paths = ('probe.txt', 'workspace-{index}/build_bias.py')
        changes = ('absent', 'same', 'different', 'lost_reply')
        for index, (admin, change, suffix) in enumerate(product((False, True), changes, paths)):
            with self.subTest(admin=admin, change=change, suffix=suffix):
                name = f'case-{index}/' + suffix.format(index=index)
                content = f'# initial 温度 {index}\n'
                data = content.encode('utf-8')
                original = data if change == 'same' else f'# separately authored {index}\n'.encode('utf-8')
                target = self.root / name
                args = {"project_id": "owned", "name": name, "content": content}
                interruptions = []

                def interrupt(publish):
                    def before(source, destination, *values, **options):
                        if Path(destination) != target:
                            return publish(source, destination, *values, **options)
                        if change in ('same', 'different'):
                            with target.open('xb') as output:
                                output.write(original)
                            interruptions.append(target.stat().st_ino)
                        result = publish(source, destination, *values, **options)
                        if change == 'lost_reply':
                            interruptions.append(target.stat().st_ino)
                            raise ConnectionError('result lost after publishing the first write')
                        return result
                    return before

                written = error = None
                with ExitStack() as active:
                    for operation in ('replace', 'rename', 'link'):
                        active.enter_context(patch.object(os, operation, side_effect=interrupt(getattr(os, operation))))
                    try:
                        written = self.write(args, admin)
                    except (ValueError, ConnectionError) as failure:
                        error = failure

                self.assertEqual(list(target.parent.iterdir()), [target])
                self.assertEqual(target.read_bytes(), original if change == 'different' else data)
                if interruptions:
                    self.assertEqual(len(interruptions), 1)
                    self.assertEqual(target.stat().st_ino, interruptions[0])
                if change == 'different':
                    self.assertIsInstance(error, ValueError)
                    self.assertRegex(str(error), 'Input hash conflict')
                elif change == 'lost_reply':
                    self.assertIsInstance(error, ConnectionError if admin or os.name != 'posix' else ValueError)
                    self.assertRegex(str(error), 'result lost after publishing')
                else:
                    self.assertIsNone(error)
                    self.assertEqual(written['sha256'], sha256(data).hexdigest())
                    prior = sha256(data).hexdigest() if change == 'same' else None
                    self.assertEqual(written['previous_sha256'], prior)
                if os.name == 'posix' and change in ('absent', 'lost_reply'):
                    self.assertEqual(stat.S_IMODE(target.stat().st_mode), 0o600)
                observed = dispatch(self.service, 'POST', '/api/workspace/read', {"project_id": "owned", "name": name}, True)
                self.assertEqual(observed['sha256'], sha256(target.read_bytes()).hexdigest())
                if change != 'different':
                    self.assertEqual(self.write(args, admin)['sha256'], observed['sha256'])
                replacement = {**args, 'content': '# next explicit edit\n'}
                if not admin:
                    with self.assertRaisesRegex(ValueError, 'expected_sha256'):
                        self.write(replacement, admin)
                    replacement['expected_sha256'] = observed['sha256']
                result = self.write(replacement, admin)
                self.assertEqual(result['previous_sha256'], observed['sha256'])
                self.assertEqual(target.read_bytes(), replacement['content'].encode('utf-8'))
