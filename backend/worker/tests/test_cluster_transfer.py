"""Filesystem/SSH-protocol fixtures only: no network, scheduler or science runs."""
import base64
import hashlib
import io
from itertools import product
import json
import os
import re
import shlex
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from studio_worker.service import Service
from studio_worker.cluster import Clusters, TRANSFER_CHUNK, parse_output
from studio_worker.server import dispatch


def payload(script):
    code = shlex.split(script)[-1]
    match = re.search(r"base64.b64decode\('([^']+)'\)", code)
    return code, json.loads(base64.b64decode(match.group(1)))


class LocalTransferWire:
    """Execute only the read-only transfer program against isolated local files."""
    calls = []
    response_sizes = []
    chunk_count = 0
    fail_chunk = None
    corrupt_chunk = False
    after_chunk = None
    manifest_name = None

    def __init__(self, profile):
        self.profile = profile

    def run(self, script, data=None, timeout=40):
        code, value = payload(script)
        if value.get("op") not in ("stat", "chunk", "list") or data is not None:
            raise AssertionError("Fixture must never execute a scheduler command")
        self.calls.append(value)
        if value["op"] == "chunk":
            type(self).chunk_count += 1
            if self.fail_chunk == self.chunk_count:
                raise ConnectionError("Fixture interrupted transport")
        completed = subprocess.run([sys.executable, "-c", code], capture_output=True, timeout=timeout)
        if completed.returncode:
            raise ValueError("Fixture remote validation rejected the request")
        out = completed.stdout.decode("utf8")
        self.response_sizes.append(len(completed.stdout))
        if value["op"] == "chunk":
            if self.corrupt_chunk:
                result = parse_output(out)
                block = base64.b64decode(result["base64"])
                result["base64"] = base64.b64encode(bytes([block[0] ^ 1]) + block[1:]).decode()
                out = "__STUDIO_JSON__" + json.dumps(result)
            if self.after_chunk:
                type(self).after_chunk(value)
        if value["op"] == "list" and self.manifest_name:
            result = parse_output(out)
            result["files"][0]["name"] = self.manifest_name
            out = "__STUDIO_JSON__" + json.dumps(result)
        return out


class ReceiptWire:
    """Scheduler receipts are fixture data; nothing is submitted."""
    calls = []
    def __init__(self, profile):
        pass
    def run(self, script, data=None, timeout=40):
        _, value = payload(script)
        self.calls.append(value)
        if data is not None:
            out = {"nonce":value["nonce"], "job_id":"123"}
        elif "job_id" in value:
            out = {"job_id":"123", "scheduler_state":"RUN", "identity_verified":True}
        else:
            out = {"text":"fixture", "offset":7}
        return "__STUDIO_JSON__"+json.dumps(out)


@unittest.skipUnless(os.name == "posix", "Read-only target program is Linux; run worker tests under WSL")
class ClusterTransfer(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.inputs = self.root/"local-inputs"; self.inputs.mkdir()
        (self.inputs/"run.py").write_text("print('fixture; not executed')\n")
        self.remote = self.root/"remote-inputs"; self.remote.mkdir()
        self.remote_runs = self.root/"remote-runs"; self.remote_runs.mkdir()
        self.service = Service(self.root/"service", schedule=False)
        self.clusters = Clusters(self.service, transport=LocalTransferWire)
        self.service.clusters = self.clusters
        p = self.clusters.register({"name":"transfer fixture", "scheduler":"lsf", "target":"fixture@example.test", "ssh_client":"/usr/bin/ssh", "remote_root":str(self.remote_runs), "read_roots":[str(self.remote)], "queue":"fixture", "environment":{"executables":{"python":sys.executable, "gpu-sampling":"/usr/bin/false"}}})
        self.cluster_id = p["id"]
        self.project = self.service.register_project({"name":"transfer fixture", "policy":{"input_roots":[str(self.inputs)], "clusters":[self.cluster_id]}})
        LocalTransferWire.calls = []; LocalTransferWire.response_sizes = []; LocalTransferWire.chunk_count = 0
        LocalTransferWire.fail_chunk = None; LocalTransferWire.corrupt_chunk = False; LocalTransferWire.after_chunk = None; LocalTransferWire.manifest_name = None
        ReceiptWire.calls = []

    def tearDown(self):
        self.service.close(); self.service.store.db.close(); self.tmp.cleanup()

    def spec(self, **changes):
        return {"project_id":self.project["id"], "cluster_id":self.cluster_id, "engine":"pydyn.md", "inputs":{"run.py":str(self.inputs/"run.py")}, "parameters":{}, "gpu":0, "max_seconds":60, "idempotency_key":"fixture-key", "resources":{"cpus":1,"gpus":0,"memory_mb":1024,"queue":"fixture"}, **changes}

    def remote_file(self, name="large.dat", data=None):
        target = self.remote/name; target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data if data is not None else b"sample0123456789"*(TRANSFER_CHUNK//8))
        return target

    def terminal(self, **changes):
        result = self.clusters.prepare(self.spec(**changes))
        run = self.clusters.raw(result["id"])
        self.clusters.save(run, status="succeeded", scientific_validation={"status":"passed","scope":"fixture receipt, not scientific validation"})
        d = Path(run["remote_directory"]); d.mkdir()
        (d/"simulation").mkdir()
        (d/"console.log").write_text("fixture complete\n")
        (d/"environment.json").write_text('{}')
        (d/"validation.json").write_text('{"status":"passed","fixture":true}')
        (d/"exit.json").write_text(json.dumps({"nonce":run["nonce"],"exit_code":0}))
        (d/"simulation"/"thermo.out").write_text("0 300 0\n")
        return run, d

    def assert_no_partial_prepare(self):
        self.assertFalse(self.service.store.list("cluster-run"))
        runs = self.service.root/"cluster-runs"
        self.assertFalse(runs.exists() and list(runs.iterdir()))

    def assert_no_partial_collection(self, run):
        self.assertFalse(list(Path(run["directory"]).glob('.collect-*')))
        self.assertFalse(self.service.store.list("artifact"))
        self.assertFalse(self.service.store.list("cluster-collection"))
        self.assertFalse((Path(run["directory"])/"results").exists())

    def test_remote_input_chunks_hashes_adapter_map_and_idempotency(self):
        source = self.remote_file()
        spec = self.spec(remote_inputs={"assets/large.dat":str(source)}, directory_name="short-test")
        first = self.clusters.prepare(spec)
        snapshot = Path(first["directory"])/"simulation"/"assets"/"large.dat"
        self.assertEqual(snapshot.read_bytes(), source.read_bytes())
        self.assertEqual(first["inputs"]["assets/large.dat"], str(source))
        asset = next(a for a in first["snapshots"] if a["name"] == "assets/large.dat")
        self.assertEqual(asset["source_kind"], "remote")
        self.assertEqual(asset["sha256"], hashlib.sha256(source.read_bytes()).hexdigest())
        self.assertGreaterEqual(LocalTransferWire.chunk_count, 2)
        self.assertTrue(all(c["length"] <= TRANSFER_CHUNK for c in LocalTransferWire.calls if c["op"] == "chunk"))
        self.assertTrue(all(n < 4*1024*1024 for n in LocalTransferWire.response_sizes))
        count = len(LocalTransferWire.calls)
        self.assertEqual(first["id"], self.clusters.prepare(spec)["id"])
        self.assertEqual(count, len(LocalTransferWire.calls))
        self.assertEqual(first["status"], "draft"); self.assertEqual(first["scientific_validation"]["status"], "not_run")
        self.assertEqual(Path(first["remote_directory"]).name, "short-test-"+first["id"])
        with tarfile.open(fileobj=io.BytesIO(self.clusters.archive(self.clusters.raw(first["id"]))), mode="r:gz") as archive:
            saved = json.load(archive.extractfile('.studio/run.json'))
            self.assertIn('assets/large.dat', saved['inputs'])
            self.assertEqual(archive.extractfile('simulation/assets/large.dat').read(), source.read_bytes())

    def test_desktop_metadata_revision_reuses_verified_mixed_snapshots(self):
        remote = self.remote_file('model.xyz', b'original remote fixture')
        original = dispatch(self.service, 'POST', '/api/cluster/prepare', {'spec':self.spec(remote_inputs={'assets/model.xyz':str(remote)})}, True)
        identifier = original['id']
        observed = dispatch(self.service, 'POST', '/api/cluster/observation', {'run_id':identifier}, True)
        frozen = {item['name']:(Path(original['directory'])/'simulation'/item['name']).read_bytes() for item in original['snapshots']}
        remote.unlink()
        (self.inputs/'run.py').write_text('changed original fixture')
        changes = {**{key:observed[key] for key in ('engine', 'resources', 'parameters', 'remote_inputs')},
            'name':'Revised fixture', 'max_seconds':45, 'inputs':{'run.py':observed['directory']+'/simulation/run.py'}}
        request = {'run_id':identifier, 'changes':changes}
        calls = list(LocalTransferWire.calls)
        with self.assertRaisesRegex(PermissionError, 'Desktop revision required'):
            dispatch(self.service, 'POST', '/api/cluster/revise', request, False)
        revised = dispatch(self.service, 'POST', '/api/cluster/revise', request, True)
        self.assertEqual(LocalTransferWire.calls, calls)
        self.assertEqual((revised['name'], revised['max_seconds']), ('Revised fixture', 45))
        self.assertEqual(revised['revision_of'], identifier)
        self.assertNotEqual(revised['id'], identifier)
        self.assertNotEqual(revised['nonce'], original['nonce'])
        self.assertNotEqual(revised['remote_directory'], original['remote_directory'])
        self.assertEqual(revised['snapshots'], original['snapshots'])
        self.assertEqual(revised['inputs'], original['inputs'])
        self.assertEqual(revised['local_inputs'], original['local_inputs'])
        self.assertEqual(revised['remote_inputs'], original['remote_inputs'])
        self.assertEqual(revised['scientific_validation'], {'status':'not_run'})
        self.assertIsNone(revised['job_id'])
        for name, content in frozen.items():
            snapshot = Path(revised['directory'])/'simulation'/name
            self.assertEqual(snapshot.read_bytes(), content)
            self.assertFalse(snapshot.samefile(Path(original['directory'])/'simulation'/name))
        parent = self.clusters.raw(identifier)
        self.assertEqual(parent['superseded_by'], revised['id'])
        self.assertEqual(parent['status'], 'draft')
        verified = dispatch(self.service, 'POST', '/api/cluster/validate', {'run_id':revised['id']}, True)
        self.assertEqual(verified['validation']['status'], 'passed')

    def test_desktop_revision_preserves_explicit_replacements_and_rejects_collisions(self):
        old = self.remote_file('old.dat', b'old fixture')
        new = self.remote_file('new.dat', b'new fixture')
        outside = self.root/'outside.dat'; outside.write_text('out of scope')
        replacement = self.inputs/'replacement.py'; replacement.write_text("print('replacement fixture')\n")
        original = self.clusters.prepare(self.spec(remote_inputs={'asset.dat':str(old)}))
        route = '/api/cluster/revise'
        before = list(LocalTransferWire.calls)
        with self.assertRaisesRegex(ValueError, 'same run filename'):
            dispatch(self.service, 'POST', route, {'run_id':original['id'], 'changes':{'inputs':{'asset.dat':str(replacement)}}}, True)
        self.assertEqual(LocalTransferWire.calls, before)
        with self.assertRaises(ValueError):
            dispatch(self.service, 'POST', route, {'run_id':original['id'], 'changes':{'remote_inputs':{'asset.dat':str(outside)}}}, True)
        self.assertNotIn('superseded_by', self.clusters.raw(original['id']))
        revised = dispatch(self.service, 'POST', route, {'run_id':original['id'], 'changes':
            {'inputs':{'run.py':str(replacement)}, 'remote_inputs':{'asset.dat':str(new)}}}, True)
        local, remote = revised['snapshots']
        self.assertEqual((local['source'], local['source_kind']), (str(replacement), 'local'))
        self.assertEqual((remote['source'], remote['source_kind']), (str(new), 'remote'))
        self.assertNotEqual(remote['remote_identity'], original['snapshots'][1]['remote_identity'])
        self.assertEqual((Path(revised['directory'])/'simulation'/'asset.dat').read_bytes(), new.read_bytes())

    def test_desktop_revision_recovers_legacy_source_maps_and_rejects_mutated_snapshot(self):
        remote = self.remote_file('asset.dat', b'original fixture')
        original = self.clusters.prepare(self.spec(remote_inputs={'asset.dat':str(remote)}))
        row = self.clusters.raw(original['id'])
        row.pop('local_inputs'); row.pop('remote_inputs')
        row['snapshots'][0].pop('source_kind')
        self.clusters.store.put('cluster-run', row)
        snapshot = Path(row['directory'])/'simulation'/'asset.dat'
        snapshot.chmod(0o644); snapshot.write_bytes(b'changed immutable snapshot')
        calls = list(LocalTransferWire.calls)
        request = {'run_id':row['id'], 'changes':{'name':'Legacy revision'}}
        with self.assertRaisesRegex(ValueError, 'Immutable input snapshot changed'):
            dispatch(self.service, 'POST', '/api/cluster/revise', request, True)
        self.assertEqual(LocalTransferWire.calls, calls)
        self.assertEqual([run['id'] for run in self.clusters.store.list('cluster-run')], [row['id']])
        self.assertEqual(list((self.service.root/'cluster-runs').iterdir()), [Path(row['directory'])])
        snapshot.write_bytes(b'original fixture'); snapshot.chmod(0o444)
        revised = dispatch(self.service, 'POST', '/api/cluster/revise', request, True)
        self.assertEqual(LocalTransferWire.calls, calls)
        self.assertEqual(revised['snapshots'], original['snapshots'])

    def test_simultaneous_prepare_retries_share_one_remote_snapshot(self):
        from concurrent.futures import ThreadPoolExecutor
        source = self.remote_file(data=b'fixture parallel retry')
        spec = self.spec(remote_inputs={'parallel.dat':str(source)})
        with ThreadPoolExecutor(max_workers=2) as executor:
            result = list(executor.map(lambda _:self.clusters.prepare(spec), range(2)))
        self.assertEqual(result[0]['id'], result[1]['id'])
        self.assertEqual(len(self.service.store.list('cluster-run')),1)
        self.assertEqual(len([c for c in LocalTransferWire.calls if c['op']=='chunk']),1)

    def test_sampling_contract_accepts_remote_only_required_names(self):
        files = {name:str(self.remote_file(name, b'fixture')) for name in ('run.in','model.xyz','GAScfg.yaml','bias.pt')}
        run = self.clusters.prepare(self.spec(engine='gpumd.sampling', inputs={}, remote_inputs=files, parameters={'bias_file':'bias.pt','structure_file':'model.xyz','cv_size':1,'cutoff':5,'mode':'metad'}, resources={'cpus':1,'gpus':1,'memory_mb':1024,'queue':'fixture'}))
        self.assertEqual(set(run['inputs']), set(files))
        self.assertEqual(run['command'], ['/usr/bin/false'])
        self.assertEqual(len(run['snapshots']), 4)

    def test_colliding_names_and_invalid_prefixes_rejected_without_transport(self):
        source = self.remote_file(data=b'fixture')
        with self.assertRaises(ValueError):
            self.clusters.prepare(self.spec(remote_inputs={'run.py':str(source)}))
        for name in ('/absolute','../escape','nested/name','.','..','-bad','bad name'):
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.clusters.prepare(self.spec(directory_name=name))
        self.assertFalse(LocalTransferWire.calls); self.assert_no_partial_prepare()

    def test_remote_paths_traversal_outside_roots_and_symlinks_rejected(self):
        source = self.remote_file(data=b'fixture')
        outside = self.root/'outside'; outside.mkdir(); (outside/'secret').write_text('fixture outside')
        (self.remote/'linked-file').symlink_to(outside/'secret')
        (self.remote/'linked-directory').symlink_to(outside, target_is_directory=True)
        for source_path in (str(outside/'secret'),str(self.remote/'..'/'outside'/'secret'),str(self.remote/'linked-file'),str(self.remote/'linked-directory'/'secret')):
            with self.subTest(path=source_path), self.assertRaises(ValueError):
                self.clusters.prepare(self.spec(remote_inputs={'asset.dat':source_path}))
            self.assert_no_partial_prepare()
        value = self.clusters.store.get('cluster', self.cluster_id); value['read_roots'] = []; self.clusters.store.put('cluster',value)
        with self.assertRaises(PermissionError):self.clusters.prepare(self.spec(remote_inputs={'asset.dat':str(source)}))

    def test_interrupted_corrupt_or_mutated_input_is_cleaned(self):
        source = self.remote_file()
        for mode in ('lost','corrupt','mutated'):
            LocalTransferWire.chunk_count = 0; LocalTransferWire.fail_chunk = 1 if mode == 'lost' else None; LocalTransferWire.corrupt_chunk = mode == 'corrupt'
            LocalTransferWire.after_chunk = (lambda _: source.write_bytes(b'changed fixture')) if mode == 'mutated' else None
            with self.subTest(mode=mode), self.assertRaises((ValueError,ConnectionError)):
                self.clusters.prepare(self.spec(remote_inputs={'asset.dat':str(source)}))
            self.assert_no_partial_prepare()

    def test_input_total_size_bound_and_empty_file(self):
        source = self.remote_file(data=b'x'*100)
        with patch('studio_worker.cluster.TRANSFER_TOTAL',64), self.assertRaises(ValueError):
            self.clusters.prepare(self.spec(remote_inputs={'asset.dat':str(source)}))
        self.assert_no_partial_prepare()
        source.write_bytes(b'')
        run = self.clusters.prepare(self.spec(remote_inputs={'empty.dat':str(source)}))
        asset = next(a for a in run['snapshots'] if a['name']=='empty.dat')
        self.assertEqual(asset['size'],0); self.assertEqual(asset['sha256'],hashlib.sha256(b'').hexdigest())

    def test_directory_prefix_is_used_by_submission_poll_and_log(self):
        self.clusters.transport = ReceiptWire
        run = self.clusters.prepare(self.spec(directory_name='pilot'))
        self.clusters.validate(run['id']); self.clusters.submit(run['id']); self.clusters.poll(run['id']); self.clusters.read(run['id'])
        self.assertEqual(len(ReceiptWire.calls),3)
        self.assertTrue(all(p['directory']=='pilot-'+run['id'] for p in ReceiptWire.calls))

    def test_result_preview_is_collected_hash_bound_and_has_no_transport(self):
        run, directory = self.terminal()
        with self.assertRaises(ValueError):
            self.clusters.result_file(run['id'], 'console.log')
        collection = self.clusters.collect(run['id'])
        calls = len(LocalTransferWire.calls)
        preview = self.clusters.result_file(run['id'], 'console.log')
        self.assertEqual(preview['text'], 'fixture complete\n')
        self.assertEqual(len(LocalTransferWire.calls),calls)
        for name in ('../exit.json','/console.log','simulation/not-collected.txt'):
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.clusters.result_file(run['id'], name)
        Path(next(a['path'] for a in collection['files'] if a['name']=='console.log')).write_text('changed after collection')
        with self.assertRaises(ValueError):
            self.clusters.result_file(run['id'], 'console.log')

    def test_snapshot_previews_read_owned_bytes_once_and_bound_the_result_read(self):
        limit = 2 * 1024 * 1024
        files = {'empty.txt': b'', 'text.txt': '原始\n'.encode(), 'binary.bin': b'x\0y',
                 'limit.txt': b'x' * limit, 'large.txt': b'x' * (limit + 1)}
        for name, data in files.items():
            (self.inputs / name).write_bytes(data)
        run, remote = self.terminal(inputs={name: str(self.inputs / name) for name in ('run.py', *files)})
        for name, data in files.items():
            (remote / name).write_bytes(data)
        collection = self.clusters.collect(run['id'], list(files))
        results = {entry['name']: Path(entry['path']) for entry in collection['files']}
        open_file, open_io = open, io.open
        calls = len(LocalTransferWire.calls)
        reader = self.service

        def observe(opener, file, opened, requested, *, append_at=None):
            identity = file.stat()
            def wrapped(name, *args, **kwargs):
                stream = opener(name, *args, **kwargs)
                if isinstance(name, int):
                    item = os.fstat(name)
                    same_file = (item.st_dev, item.st_ino) == (identity.st_dev, identity.st_ino)
                else:
                    same_file = isinstance(name, (str, Path)) and Path(name) == file
                if same_file:
                    opened.append(name)
                    read = stream.read
                    def tracked(size=-1):
                        requested.append(size)
                        if append_at is not None and (size < 0 or size in (append_at, limit + 1)):
                            with open_file(file, 'wb') as writer:
                                writer.write(b'z' * (limit + 17))
                        return read(size)
                    stream.read = tracked
                return stream
            return wrapped

        for kind, (name, source) in product(('input', 'result'), files.items()):
            route = '/api/cluster/' + kind
            arguments = {'run_id': run['id'], 'name': name}
            file = (Path(run['directory']) / 'simulation' / name) if kind == 'input' else results[name]
            with self.subTest(kind=kind, name=name):
                opened, requested = [], []
                with (patch('builtins.open', observe(open_file, file, opened, requested)),
                      patch('io.open', observe(open_io, file, opened, requested))):
                    preview = dispatch(reader, 'POST', route, arguments, True)
                self.assertEqual((preview['size'], preview['sha256']), (len(source), hashlib.sha256(source).hexdigest()))
                self.assertEqual(preview['preview_available'], name not in ('binary.bin', 'large.txt'))
                if preview['preview_available']:
                    self.assertEqual(preview['text'], source.decode())
                else:
                    self.assertNotIn('text', preview)
                self.assertEqual(len(opened), 1)
                self.assertTrue(requested and all(0 <= size <= limit + 1 for size in requested), requested)

            if len(source) <= limit:
                with self.subTest(kind=kind, name=name, publication='grows while reading'):
                    file.chmod(0o600)
                    opened, requested = [], []
                    append_at = len(source) + 1
                    with (patch('builtins.open', observe(open_file, file, opened, requested, append_at=append_at)),
                          patch('io.open', observe(open_io, file, opened, requested, append_at=append_at)),
                          self.assertRaisesRegex(ValueError, 'changed')):
                        dispatch(reader, 'POST', route, arguments, True)
                    self.assertEqual(file.stat().st_size, limit + 17)
                    self.assertTrue(requested and all(0 <= size <= limit + 1 for size in requested), requested)
                    self.assertEqual(requested, [append_at])
        original = files['text.txt']
        results['text.txt'].write_bytes(original)
        result_id = next(entry['id'] for entry in collection['files'] if entry['name'] == 'text.txt')
        stored = self.service.store.get('artifact', result_id)
        self.service.store.put('artifact', {**stored, 'size': len(original) + 1})
        with self.assertRaisesRegex(ValueError, 'Collected result changed'):
            dispatch(reader, 'POST', '/api/cluster/result', {'run_id': run['id'], 'name': 'text.txt'}, True)
        self.assertEqual(len(LocalTransferWire.calls), calls)

    def test_reopen_collections_lists_only_saved_metadata_and_deduplicates_files(self):
        run, _ = self.terminal()
        scope = {"run_id": run["id"], "project_id": run["project_id"], "cluster_id": run["cluster_id"]}
        request = {**scope, "list": True}
        def read():
            return dispatch(self.service, "POST", "/api/cluster/result", request, admin=True)
        self.assertEqual(read(), {**scope, "files": []})
        self.clusters.collect(run["id"], ["console.log"])
        collection = self.clusters.collect(run["id"], ["console.log", "simulation/thermo.out"])
        expected = [{key: asset[key] for key in ("id", "name", "size", "sha256")} for asset in collection["files"]]
        self.service.close()
        self.service.store.db.close()
        self.service = Service(self.root/"service", schedule=False)
        self.clusters = self.service.clusters
        with (patch.object(self.clusters, "transport", side_effect=AssertionError("No SSH")),
              patch.object(self.service.store, "list", side_effect=AssertionError("No global inventory")),
              patch.object(Path, "read_bytes", side_effect=AssertionError("No result body")),
              patch("studio_worker.cluster.digest", side_effect=AssertionError("No file hashing"))):
            self.assertEqual(read(), {**scope, "files": expected})
        for payload in ({"run_id": run["id"], "list": True}, {**request, "list": 1},
                        {**request, "name": "console.log"}):
            with self.assertRaises(ValueError):
                dispatch(self.service, "POST", "/api/cluster/result", payload, admin=True)

    def test_metadata_and_preview_require_the_original_authorized_project_and_cluster(self):
        run, _ = self.terminal()
        self.clusters.collect(run["id"], ["console.log"])
        scope = {"run_id": run["id"], "project_id": run["project_id"], "cluster_id": run["cluster_id"]}
        def read(arguments):
            return dispatch(self.service, "POST", "/api/cluster/result", arguments, admin=True)
        with patch.object(self.clusters, "transport", side_effect=AssertionError("No SSH")):
            self.assertEqual(read({**scope, "name":"console.log"})["text"], "fixture complete\n")
            for mode in ({"list": True}, {"name": "console.log"}):
                for key in ("project_id", "cluster_id"):
                    with self.assertRaises(PermissionError):
                        read({**scope, **mode, key: "other"})
            project = self.service.store.get("project", scope["project_id"])
            project["policy"]["clusters"] = []
            self.service.store.put("project", project)
            for mode in ({"list": True}, {"name": "console.log"}):
                with self.assertRaises(PermissionError):
                    read({**scope, **mode})

    def test_collection_pointer_cannot_mix_records_from_another_run(self):
        original, _ = self.terminal()
        saved = self.clusters.collect(original["id"], ["console.log"])
        other, _ = self.terminal(idempotency_key="independent")
        self.clusters.save(other, collection_ids=[saved["manifest"]["id"]])
        request = {"run_id": other["id"], "project_id": other["project_id"], "cluster_id": other["cluster_id"], "list": True}
        with self.assertRaisesRegex(ValueError, "Collection receipt differs"):
            dispatch(self.service, "POST", "/api/cluster/result", request, admin=True)

    def test_terminal_collection_hashes_default_whitelist_and_stable_asset_ids(self):
        run, directory = self.terminal(directory_name='pilot')
        (directory/'simulation'/'not-a-default.secret').write_text('fixture unselected')
        first = self.clusters.collect(run['id'])
        self.assertEqual(first['manifest']['transfer_status'],'passed')
        self.assertEqual(len(first['files']),5)
        self.assertNotIn('simulation/not-a-default.secret',[x['name'] for x in first['files']])
        for asset in first['files']:
            self.assertEqual(hashlib.sha256(Path(asset['path']).read_bytes()).hexdigest(),asset['sha256'])
            self.assertEqual(asset['metadata']['source']['run_id'],run['id'])
            self.assertEqual(asset['metadata']['source']['remote_sha256'],asset['sha256'])
        second = self.clusters.collect(run['id'])
        self.assertEqual(first['manifest'], second['manifest'])
        self.assertEqual(first['files'],second['files'])
        self.assertEqual(len(self.service.store.list('artifact')),5)
        self.assertEqual(len(self.service.store.list('cluster-collection')),1)

    def test_collect_requires_terminal_run_and_safe_selected_names(self):
        run = self.clusters.prepare(self.spec())
        with self.assertRaises(ValueError):self.clusters.collect(run['id'])
        self.assertFalse(LocalTransferWire.calls)
        raw = self.clusters.raw(run['id']); self.clusters.save(raw,status='failed')
        for names in (['../outside'],['/absolute'],['nested/../outside'],['.studio/run.json'],['collection.json'],['console.log','console.log'],[]):
            with self.subTest(names=names), self.assertRaises(ValueError):self.clusters.collect(run['id'],names)
        self.assertFalse(LocalTransferWire.calls)

    def test_result_symlink_or_unexpected_manifest_cannot_escape(self):
        run, directory = self.terminal()
        outside = self.root/'outside-result'; outside.write_text('outside fixture')
        (directory/'simulation'/'linked.out').symlink_to(outside)
        with self.assertRaises(ValueError):self.clusters.collect(run['id'],['simulation/linked.out'])
        self.assert_no_partial_collection(run)
        LocalTransferWire.manifest_name = '../outside'
        with self.assertRaises(ValueError):self.clusters.collect(run['id'],['console.log'])
        self.assert_no_partial_collection(run)

    def test_interrupted_collection_leaves_no_partial_assets(self):
        run, directory = self.terminal()
        (directory/'simulation'/'dump.xyz').write_bytes(b'x'*(TRANSFER_CHUNK+9))
        LocalTransferWire.fail_chunk = 2
        with self.assertRaises(ConnectionError):self.clusters.collect(run['id'],['console.log','simulation/dump.xyz'])
        self.assert_no_partial_collection(run)

    def test_collection_publication_retries_only_the_same_complete_result(self):
        faults = ('rename_reply', 'database_abort', 'committed_reply')
        copies = ('original', 'edited_file', 'different_run')
        for index, (fault, copies_state) in enumerate(product(faults, copies)):
            with self.subTest(fault=fault, copies=copies_state):
                run, remote = self.terminal(idempotency_key=f'collection-recovery-{index}')
                names = ['console.log', 'simulation/thermo.out']
                request = {'run_id': run['id'], 'names': names}
                scope = {key: run[key] for key in ('project_id', 'cluster_id')}
                scope['run_id'] = run['id']
                store = self.service.store
                real_rename = os.rename
                real_save = self.clusters.save

                def lost_rename_reply(source, target):
                    real_rename(source, target)
                    raise ConnectionError('lost reply after candidate publication')

                def lost_commit_reply(*args, **kwargs):
                    real_save(*args, **kwargs)
                    raise ConnectionError('lost reply after collection commit')

                def collect():
                    return dispatch(self.service, 'POST', '/api/cluster/collect', request, True)

                with patch('studio_worker.cluster.time.time', return_value=100 + index):
                    if fault == 'rename_reply':
                        with patch('studio_worker.cluster.os.rename', side_effect=lost_rename_reply), self.assertRaises(ConnectionError):
                            collect()
                    elif fault == 'database_abort':
                        with store.database_access(), store.db:
                            store.db.execute("""CREATE TEMP TRIGGER abort_collection BEFORE INSERT ON objects
                                WHEN new.kind = 'cluster-collection' BEGIN SELECT RAISE(ABORT, 'collection interrupted'); END""")
                        with self.assertRaisesRegex(sqlite3.IntegrityError, 'collection interrupted'):
                            collect()
                    else:
                        with patch.object(self.clusters, 'save', side_effect=lost_commit_reply), self.assertRaises(ConnectionError):
                            collect()

                local = Path(run['directory'])
                collection, = (local / 'results').iterdir()
                manifest_file = collection / 'collection.json'
                manifest = json.loads(manifest_file.read_bytes())
                committed = fault == 'committed_reply'
                with self.subTest(check='atomic metadata'):
                    self.assertEqual(store.db_exists('cluster-collection', manifest['id']), committed)
                    self.assertEqual([store.db_exists('artifact', entry['artifact_id']) for entry in manifest['files']],
                                     [committed] * len(names))
                    self.assertEqual(self.clusters.raw(run['id']).get('collection_ids', []), [manifest['id']] if committed else [])
                with self.subTest(check='public preview'):
                    original = {**scope, 'name': names[0]}
                    if committed:
                        value = dispatch(self.service, 'POST', '/api/cluster/result', original, True)
                        self.assertEqual(value['text'], (remote / names[0]).read_text(encoding='utf-8'))
                    else:
                        with self.assertRaisesRegex(ValueError, 'Collect the selected recorded result first'):
                            dispatch(self.service, 'POST', '/api/cluster/result', original, True)
                if copies_state == 'edited_file':
                    (collection / names[0]).write_bytes(b'independent local edit')
                elif copies_state == 'different_run':
                    manifest_file.write_text(json.dumps({**manifest, 'run_id': 'foreign-run'}), encoding='utf-8')
                readback = {name: (collection / name).read_bytes() for name in [*names, 'collection.json']}

                self.service.close()
                store.db.close()
                self.service = Service(self.root / 'service', schedule=False)
                self.clusters = Clusters(self.service, transport=LocalTransferWire)
                self.service.clusters = self.clusters
                with patch('studio_worker.cluster.time.time', return_value=1000 + index):
                    if copies_state == 'original':
                        accepted = collect()
                        self.assertEqual(accepted['manifest'], manifest)
                        self.assertEqual(collect(), accepted)
                        preview = dispatch(self.service, 'POST', '/api/cluster/result', {**scope, 'list': True}, True)
                        self.assertEqual({row['name'] for row in preview['files']}, set(names))
                        for row in accepted['files']:
                            self.assertEqual(Path(row['path']).read_bytes(), (remote / row['name']).read_bytes())
                    else:
                        with self.assertRaises(ValueError):
                            collect()
                        self.assertEqual(self.clusters.raw(run['id']).get('collection_ids', []),
                                         [manifest['id']] if fault == 'committed_reply' else [])
                self.assertEqual({name: (collection / name).read_bytes() for name in readback}, readback)
                self.assertEqual(list((local / 'results').iterdir()), [collection])
                self.assertFalse(list(local.glob('.collect-*')))

    def test_existing_remote_or_local_content_conflict_is_never_overwritten(self):
        run, directory = self.terminal()
        first = self.clusters.collect(run['id'],['console.log']); asset=first['files'][0]
        target=Path(asset['path']); before=target.read_bytes()
        (directory/'console.log').write_text('different fixture result')
        with self.assertRaises(ValueError):self.clusters.collect(run['id'],['console.log'])
        self.assertEqual(target.read_bytes(),before); self.assertEqual(len(self.service.store.list('artifact')),1)
        (directory/'console.log').write_bytes(before); target.write_text('local edit')
        with self.assertRaises(ValueError):self.clusters.collect(run['id'],['console.log'])
        self.assertEqual(target.read_text(),'local edit')
        self.assertFalse(list(Path(run['directory']).glob('.collect-*')))

    def test_collection_adds_new_files_without_changing_existing_asset_identity(self):
        run, directory = self.terminal()
        first=self.clusters.collect(run['id'],['console.log'])['files'][0]
        second=self.clusters.collect(run['id'],['console.log','simulation/thermo.out'])
        self.assertEqual(next(a for a in second['files'] if a['name']=='console.log'),first)
        self.assertEqual(len(self.service.store.list('artifact')),2)
        self.assertEqual(len(self.service.store.list('cluster-collection')),2)

    def test_default_collection_recovers_native_sampling_history_as_assets(self):
        run, directory = self.terminal()
        history=directory/"simulation/sampling-logs/GASGaussian.txt"
        history.parent.mkdir(parents=True,exist_ok=True)
        history.write_text("0.5 0.1 0.001\n1.0 0.1 0.0009\n")
        recovered=self.clusters.collect(run['id'])
        asset=next(a for a in recovered['files'] if a['name']=='simulation/sampling-logs/GASGaussian.txt')
        self.assertEqual(Path(asset['path']).read_bytes(),history.read_bytes())
        self.assertEqual(asset['sha256'],hashlib.sha256(history.read_bytes()).hexdigest())

    def test_explicit_missing_result_is_an_error_and_default_missing_is_recorded(self):
        run, _ = self.terminal()
        with self.assertRaises(ValueError):self.clusters.collect(run['id'],['absent.out'])
        self.assert_no_partial_collection(run)
        recovered=self.clusters.collect(run['id'])
        self.assertIn('simulation/dump.xyz',recovered['manifest']['missing'])

    def test_collection_total_bound_and_different_selection_manifests(self):
        run, directory = self.terminal()
        with patch('studio_worker.cluster.TRANSFER_TOTAL', 4), self.assertRaises(ValueError):
            self.clusters.collect(run['id'],['console.log'])
        self.assert_no_partial_collection(run)
        selected=self.clusters.collect(run['id'],['console.log'])
        default=self.clusters.collect(run['id'])
        self.assertEqual(selected['manifest']['missing'],[])
        self.assertNotEqual(selected['manifest']['id'],default['manifest']['id'])
        self.assertTrue(default['manifest']['missing'])
        self.assertEqual(selected['files'][0]['id'], next(a['id'] for a in default['files'] if a['name']=='console.log'))

    def test_input_preview_is_local_snapshot_only_immutable_bounded_and_binary_aware(self):
        binary=self.remote_file('bias.pt',b'\x00\xffbinary fixture')
        run=self.clusters.prepare(self.spec(remote_inputs={'bias.pt':str(binary)}))
        calls=len(LocalTransferWire.calls)
        preview=self.clusters.input_file(run['id'],'run.py')
        self.assertEqual(preview['text'],(self.inputs/'run.py').read_text()); self.assertFalse(preview['editable']); self.assertEqual(preview['size'],len(preview['text'].encode()))
        binary_preview=self.clusters.input_file(run['id'],'bias.pt')
        self.assertTrue(binary_preview['binary']); self.assertFalse(binary_preview['preview_available']); self.assertNotIn('text',binary_preview)
        for name in ('not-recorded','../run.json','/run.py'):
            with self.subTest(name=name),self.assertRaises(ValueError):self.clusters.input_file(run['id'],name)
        self.assertEqual(calls,len(LocalTransferWire.calls))
        target=Path(run['directory'])/'simulation'/'run.py'; target.chmod(0o600); target.write_text('changed')
        with self.assertRaises(ValueError):self.clusters.input_file(run['id'],'run.py')

    def test_input_preview_declines_large_text_without_truncation(self):
        big=self.inputs/'big.txt'; big.write_bytes(b'x'*(2*1024*1024+1))
        run=self.clusters.prepare(self.spec(inputs={'run.py':str(self.inputs/'run.py'),'big.txt':str(big)}))
        result=self.clusters.input_file(run['id'],'big.txt')
        self.assertFalse(result['preview_available']); self.assertNotIn('text',result)
        self.assertEqual(result['sha256'],hashlib.sha256(big.read_bytes()).hexdigest())
