"""Compare two worker checkouts through real SQLite and the workspace read route."""

import argparse
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time


REPOSITORY = Path(__file__).resolve().parents[1]
CURRENT = REPOSITORY / 'backend/worker'
SAMPLES = 48


def imports(worker):
    sys.path.insert(0, str(worker))
    from studio_worker.server import dispatch
    from studio_worker.service import Service
    return Service, dispatch


def seed(Service, root, count):
    service = Service(root, schedule=False)
    try:
        inputs = root / 'registered'
        inputs.mkdir()
        (inputs / 'input.txt').write_text('isolated signed-off input\n室温\n', encoding='utf-8')
        service.register_project({'id': 'project', 'name': 'Fixture project', 'policy': {
            'input_roots': [str(inputs)], 'engines': [], 'environments': [],
        }})
        for index in range(count):
            identity = f'prior-run-{index}'
            service.store.add_run({
                'id': identity, 'project_id': 'unrelated', 'idempotency_key': identity,
                'request_hash': identity, 'status': 'succeeded',
                'directory': str(root / 'runs' / identity),
                'provenance': {'observations': 'saved synthetic receipt ' * 150},
            })
    finally:
        service.close()
        service.store.db.close()


def sample(worker, root):
    Service, dispatch = imports(worker)
    service = Service(root, schedule=False)
    request = {'project_id': 'project', 'name': str(root / 'registered/input.txt')}
    times = []
    try:
        initial = dispatch(service, 'POST', '/api/workspace/read', request)
        for index in range(SAMPLES + 8):
            start = time.perf_counter_ns()
            result = dispatch(service, 'POST', '/api/workspace/read', request)
            elapsed = (time.perf_counter_ns() - start) / 1e6
            if result != initial:
                raise AssertionError('An identical request changed its observed input')
            if index >= 8:
                times.append(elapsed)
    finally:
        service.close()
        service.store.db.close()
    times.sort()
    return {'receipt': initial, 'p50Ms': times[23], 'p95Ms': times[45]}


def compare(baseline):
    Service, _ = imports(CURRENT)
    results = []
    with tempfile.TemporaryDirectory(prefix='aimlab-workspace-read-') as directory:
        for index, count in enumerate((0, 200, 3000, 10000)):
            root = Path(directory) / f'fixture-{count}'
            seed(Service, root, count)
            measurements = {}
            order = [('baseline', baseline), ('candidate', CURRENT)]
            for name, worker in (order if index % 2 == 0 else reversed(order)):
                raw = subprocess.check_output([
                    sys.executable, '-B', __file__, '--sample-worker', str(worker), '--root', str(root),
                ])
                measurements[name] = json.loads(raw)
            before, after = measurements['baseline'], measurements['candidate']
            if before.pop('receipt') != after.pop('receipt'):
                raise AssertionError(f'Workspace read changed at {count} unrelated jobs')
            results.append({'unrelatedJobs': count, 'samplesPerVersion': SAMPLES,
                            **measurements, 'p50Speedup': before['p50Ms'] / after['p50Ms']})
    return {'scope': 'Worker dispatch, persisted SQLite jobs and an actual registered project file',
            'python': sys.version.split()[0], 'platform': sys.platform, 'results': results}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('baseline', type=Path, nargs='?')
    parser.add_argument('--sample-worker', type=Path)
    parser.add_argument('--root', type=Path)
    args = parser.parse_args()
    if args.sample_worker and args.root:
        result = sample(args.sample_worker.resolve(strict=True), args.root.resolve(strict=True))
    elif args.baseline:
        result = compare(args.baseline.resolve(strict=True))
    else:
        parser.error('Pass the baseline checkout backend/worker directory')
    print(json.dumps(result, indent=2))
