"""Exercise local paging and the exact standalone SSH read program without network access."""
from contextlib import contextmanager
import hashlib
from itertools import product
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from studio_worker.server import dispatch
from studio_worker.service import Service
import test_cluster_transfer


PAGE = 256 * 1024
CHARACTERS = ("é", "界", "🧪")


class LocalLogTransport:
    def __init__(self, _):
        pass

    def run(self, script, data=None, timeout=40):
        code, request = test_cluster_transfer.payload(script)
        if data is not None or request.get("name") != "console.log":
            raise AssertionError("Only the production read-only log script is allowed")
        completed = subprocess.run([sys.executable, "-c", code], capture_output=True, timeout=timeout, check=True)
        return completed.stdout.decode("utf-8")


class LogDecodingInvariants(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        inputs = root / "inputs"
        inputs.mkdir()
        source = inputs / "run.py"
        source.write_text("# log fixture, not executed\n", encoding="utf-8")
        self.service = Service(root / "worker", schedule=False)
        self.addCleanup(self.service.store.db.close)
        self.addCleanup(self.service.close)
        environment = self.service.register_environment({"name": "log fixture", "executables": {"python": sys.executable}})
        project = self.service.register_project({"name": "log fixture", "policy": {
            "input_roots": [str(inputs)], "environments": [environment["id"]],
        }})
        self.run = self.service.prepare({
            "project_id": project["id"], "environment_id": environment["id"], "idempotency_key": "log-fixture",
            "gpu": 0, "max_seconds": 10, "engine": "pydyn.md", "inputs": {"run.py": str(source)},
        })
        self.targets = [
            (self.service, "/api/run/log", {"run_id": self.run["id"]}, Path(self.run["directory"]) / "console.log"),
            (self.service, "/api/run/file", {"run_id": self.run["id"], "name": "view.txt"},
             Path(self.run["directory"]) / "results" / "view.txt"),
        ]
        self.cluster = None
        if os.name == "posix":
            self.cluster = test_cluster_transfer.ClusterTransfer()
            self.cluster.setUp()
            self.addCleanup(self.cluster.tearDown)
            self.cluster_run, directory = self.cluster.terminal()
            self.cluster.clusters.transport = LocalLogTransport
            self.targets.append((self.cluster.service, "/api/cluster/log", {"run_id": self.cluster_run["id"]},
                                 directory / "console.log"))

    def set_run_state(self, state):
        self.run = self.service.store.update(self.run, status=state)
        if self.cluster:
            self.cluster_run = self.cluster.clusters.save(self.cluster_run, status=state)

    @staticmethod
    def read(target, offset=0):
        service, route, request, _ = target
        return dispatch(service, "POST", route, {**request, "offset": offset}, True)

    def test_every_utf8_byte_boundary_keeps_the_original_text_and_cursor(self):
        self.set_run_state("succeeded")
        for target in self.targets:
            _, route, _, path = target
            for character in CHARACTERS:
                encoded = character.encode("utf-8")
                for split in range(1, len(encoded)):
                    with self.subTest(route=route, width=len(encoded), split=split):
                        prefix = b"x" * (PAGE - split)
                        payload = prefix + encoded + b"\n"
                        path.write_bytes(payload)
                        before = self.read(target)
                        after = self.read(target, before["offset"])
                        self.assertEqual(before["offset"], len(prefix))
                        self.assertEqual(after["offset"], len(payload))
                        self.assertEqual(hashlib.sha256((before["text"] + after["text"]).encode("utf-8")).digest(),
                                         hashlib.sha256(payload).digest())

    def test_live_append_retries_incomplete_bytes_and_terminal_log_flushes_invalid_tail(self):
        for target in self.targets:
            _, route, _, path = target
            for character in CHARACTERS:
                encoded = character.encode("utf-8")
                for split in range(1, len(encoded)):
                    with self.subTest(route=route, width=len(encoded), split=split):
                        self.set_run_state("running")
                        path.write_bytes(b"tail: " + encoded[:split])
                        before = self.read(target)
                        self.assertEqual((before["text"], before["offset"]), ("tail: ", 6))
                        with path.open("ab") as stream:
                            stream.write(encoded[split:] + b"\n")
                        after = self.read(target, before["offset"])
                        self.assertEqual((after["text"], after["offset"]), (character + "\n", 7 + len(encoded)))
                        path.write_bytes(b"x\xff" + encoded[:split])
                        self.set_run_state("failed")
                        terminal = self.read(target)
                        self.assertEqual((terminal["text"], terminal["offset"]), ("x\ufffd\ufffd", 2 + split))

    def test_local_pages_keep_cursor_and_size_on_the_open_file_after_publication(self):
        current = b'0123456789'
        publication = {
            'unchanged': (None, False),
            'replace with smaller before open': (b'AB', True),
            'replace with larger before open': (b'ABC' * 12, True),
        }
        if os.name == 'posix':
            publication.update({
                'replace with smaller after open': (b'AB', False),
                'replace with larger after open': (b'ABC' * 12, False),
                'unlink after open': (None, False),
            })
        open_file = open
        for state, target, (scenario, (replacement, before)), requested in product(
            ('running', 'succeeded'), self.targets[:2], publication.items(), (0, 3, 17),
        ):
            _, route, request, path = target
            with self.subTest(state=state, route=route, publication=scenario, offset=requested):
                self.set_run_state(state)
                path.write_bytes(current)
                staged = path.with_suffix('.next')
                if replacement is not None:
                    staged.write_bytes(replacement)

                @contextmanager
                def open_across_publication(filename, mode):
                    self.assertEqual(Path(filename), path)
                    if before:
                        staged.replace(path)
                    with open_file(filename, mode) as stream:
                        if replacement is not None and not before:
                            staged.replace(path)
                        elif scenario == 'unlink after open':
                            path.unlink()
                        yield stream

                with patch('studio_worker.workspace.run_artifacts.open', open_across_publication, create=True):
                    value = self.read(target, requested)
                observed = replacement if before else current
                is_log = route == '/api/run/log'
                begin = min(requested, len(observed)) if is_log else requested
                page = observed[begin:]
                expected = {'text': page.decode(), 'offset': begin + len(page)}
                if not is_log:
                    expected.update(name=request['name'], size=len(observed))
                self.assertEqual(value, expected)
