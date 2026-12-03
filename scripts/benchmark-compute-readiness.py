"""Measure Compute Environments and compute_readiness over authenticated loopback HTTP."""

import argparse
from contextlib import closing
from hashlib import sha256
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import json
from math import ceil
from pathlib import Path
import sqlite3
import statistics
import subprocess
import sys
import tempfile
from threading import Thread
from time import perf_counter_ns


CURRENT = Path(__file__).resolve().parents[1] / 'backend/worker'
COUNTS = (0, 1, 16, 64, 256, 512)
WARMUPS, SAMPLES = 3, 24
REQUEST = json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': 'tools/call',
                      'params': {'name': 'compute_readiness', 'arguments': {}}})


def load_worker(worker):
    sys.path.insert(0, str(worker))
    from studio_worker.compute.compute_setup import signature
    from studio_worker.server import dispatch, handler_factory, mcp_tool_call, tools
    from studio_worker.service import Service
    return Service, signature, handler_factory, dispatch, mcp_tool_call, tools


def close_service(service):
    service.close()
    service.store.db.close()


def seed(Service, signature, root, count):
    service = Service(root, schedule=False)
    try:
        keys = ('executables', 'repositories', 'variables')
        for index in range(count):
            identifier = f'env-{index:05d}'
            configuration = {'executables': {'python': sys.executable},
                             'repositories': {'pydyn': str(root / 'pydyn')},
                             'variables': {}}
            modules = {name: {'available': index % 5 != 0, 'path': str(root / 'modules' / name), 'version': 'fixture'}
                       for name in ('torch', 'ase', 'pydyn', 'pygas', 'numpy', 'hotpp', 'hotham')}
            observation = {'cuda': {'torch': {'available': index % 2 == 0}}, 'modules': modules,
                           'python': sys.executable, 'version': sys.version.split()[0]}
            service.register_environment({'id': identifier, 'name': f'环境 {index}', **configuration,
                                          'discovery': {'observed_at': index, 'observation': observation}})
            if index % 4 != 2:
                matched = signature({key: configuration[key] for key in keys})
                service.store.put('environment-observation', {'id': identifier,
                                  'configuration': matched if index % 4 != 1 else 'stale',
                                  'observed_at': 2000 + index, 'observation': observation})
            if index % 4 == 3:
                service.store.put('environment-observation', {'id': 'detached-' + identifier,
                                  'configuration': 'detached', 'observed_at': 5000 + index,
                                  'observation': observation})
        service.clusters.register({'id': 'fixture', 'name': 'Registered fixture', 'scheduler': 'slurm',
                                   'host': 'isolated-fixture.invalid', 'username': 'fixture-user',
                                   'ssh_client': '/usr/bin/ssh', 'remote_root': '/tmp/fixture'})
    finally:
        close_service(service)


def request(port, token, method, route, body=None):
    with closing(HTTPConnection('127.0.0.1', port, timeout=30)) as connection:
        connection.request(method, route, body, {'Authorization': f'Bearer {token}'})
        response = connection.getresponse()
        return response.status, response.read()


def time_route(run, sample_count):
    start = perf_counter_ns()
    status, body = run()
    cold = (perf_counter_ns() - start) / 1e6
    assert status == 200, (status, body[:200])
    samples = []
    for index in range(WARMUPS + sample_count):
        start = perf_counter_ns()
        result = run()
        elapsed = (perf_counter_ns() - start) / 1e6
        assert result == (status, body), 'Readiness changed in an idle fixture'
        if index >= WARMUPS:
            samples.append(elapsed)
    return body, {'firstMs': cold, 'p50Ms': statistics.median(samples),
                  'p95Ms': sorted(samples)[ceil(len(samples) * .95) - 1], 'samplesMs': samples,
                  'responseBytes': len(body), 'responseSha256': sha256(body).hexdigest()}


def sample(worker, root, count, sample_count):
    Service, _, make_handler, dispatch, call, tools = load_worker(worker)
    service = Service(root, schedule=False)
    tokens = {'admin': 'benchmark-local-admin-only', 'mcp': 'benchmark-local-tool-only'}
    handler = make_handler(service, tokens, dispatch=dispatch, mcp_tool_call=call, tools=tools)
    route = '/api/compute/readiness'
    try:
        with ThreadingHTTPServer(('127.0.0.1', 0), handler) as server:
            port = server.server_port
            thread = Thread(target=server.serve_forever)
            thread.start()
            try:
                assert request(port, '', 'GET', route)[0] == 401
                assert request(port, tokens['mcp'], 'GET', route)[0] == 403
                desktop, desktop_times = time_route(lambda: request(port, tokens['admin'], 'GET', route), sample_count)
                model, model_times = time_route(lambda: request(port, tokens['mcp'], 'POST', '/mcp', REQUEST), sample_count)
            finally:
                server.shutdown()
                thread.join()
        desktop_result = json.loads(desktop)
        reply = json.loads(model)['result']
        assert reply['isError'] is False, reply
        model_result = json.loads(reply['content'][0]['text'])
        for view in (desktop_result, model_result):
            assert len(view['environments']) == count
            assert all(row['scientific_status'] == 'not_run' for row in view['environments'])
            assert 'isolated-fixture.invalid' not in json.dumps(view)
        assert not service.store.runs()
        return {'desktop': desktop_times, 'model': model_times}
    finally:
        close_service(service)


def compare(baseline, counts=COUNTS, sample_count=SAMPLES):
    Service, signature, *_ = load_worker(CURRENT)
    result = []
    with tempfile.TemporaryDirectory(prefix='aimlab-compute-readiness-') as directory:
        for index, count in enumerate(counts):
            root = Path(directory) / f'fixture-{count}'
            seed(Service, signature, root, count)
            measurements = {}
            versions = [('baseline', baseline), ('candidate', CURRENT)]
            for name, checkout in versions if index % 2 == 0 else reversed(versions):
                measurements[name] = json.loads(subprocess.check_output([
                    sys.executable, '-B', __file__, '--worker', str(checkout), '--root', str(root),
                    '--count', str(count), '--samples', str(sample_count),
                ]))
            before, after = measurements['baseline'], measurements['candidate']
            speedup = {}
            for route in ('desktop', 'model'):
                assert before[route]['responseSha256'] == after[route]['responseSha256'], (route, count)
                speedup[route] = before[route]['p50Ms'] / after[route]['p50Ms']
            result.append({'registeredEnvironments': count, **measurements, 'p50Speedup': speedup})
    return {'scope': 'Worker HTTP handlers, SQLite, Python request clients and TCP loopback; no scheduler or engine runs',
            'python': sys.version.split()[0], 'sqlite': sqlite3.sqlite_version, 'platform': sys.platform,
            'warmSamplesPerRoutePerVersion': sample_count, 'results': result}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('baseline', type=Path, nargs='?')
    parser.add_argument('--worker', type=Path)
    parser.add_argument('--root', type=Path)
    parser.add_argument('--count', type=int)
    parser.add_argument('--environments', type=int, nargs='+', default=COUNTS)
    parser.add_argument('--samples', type=int, default=SAMPLES)
    args = parser.parse_args()
    if args.samples < 1 or any(count < 0 for count in args.environments) or (args.count is not None and args.count < 0):
        parser.error('Sample count must be positive and environment counts must be nonnegative')
    if args.worker and args.root and args.count is not None:
        result = sample(args.worker.resolve(strict=True), args.root.resolve(strict=True), args.count, args.samples)
    elif args.baseline:
        result = compare(args.baseline.resolve(strict=True), args.environments, args.samples)
    else:
        parser.error('Pass the baseline checkout backend/worker directory')
    print(json.dumps(result, indent=2))
