"""Observe each output independently after the original invocation exits."""
import csv
import math
from pathlib import Path
import time

from studio_worker.workspace.roadmap_tools import FORMATS, TOOLS, consumed, file_identity
from studio_worker.workspace import roadmap_magus


OBSERVATION_ERRORS = (OSError, ValueError, KeyError, TypeError, csv.Error, OverflowError, RuntimeError)


def exact_file(path):
    path = Path(path)
    try:
        resolved = path.resolve(strict=True)
    except RuntimeError as error:
        raise ValueError('Original file path has a link cycle: ' + path.name) from error
    if resolved != path or not path.is_file():
        raise ValueError('Expected an original regular file: ' + path.name)
    return path


def collect_outputs(state, node, active, run, root):
    produced, ports = {}, {}
    magus_run = run if node['tool'] in roadmap_magus.magus.ENGINES else roadmap_magus.queue_result(node, root)
    for port, ref in node['outputs'].items():
        path = root / ref['name']
        evidence = {'resource': ref['resource'], 'path': str(path), 'format': ref['format'],
                    'producer': {'step_id': node['id'], 'port': port, 'run_id': run['id']},
                    'observed_at': time.time()}
        ports[port] = evidence
        try:
            exact_file(path)
            observer = FORMATS.get(ref['format'])
            if observer is None and node['tool'] in TOOLS:
                raise ValueError('Missing observer for registered output format')
            observed = (roadmap_magus.observation(magus_run, ref, path) if magus_run and ref['name'] != 'magus-receipt.json'
                        else observer(path) if observer else {**file_identity(path), 'facts': {}})
            interval = observed['facts'].get('interval_fs')
            if isinstance(interval, float) and not math.isfinite(interval):
                # Finite frame endpoints can have a difference outside the float range.
                del observed['facts']['interval_fs']
            exact_file(path)
            evidence.update(status='observed', **observed)
            produced[ref['resource']] = {**ref, **observed, 'path': str(path),
                                         'observed_at': evidence['observed_at'], 'producer': evidence['producer']}
        except OBSERVATION_ERRORS as error:
            evidence.update(status='missing' if isinstance(error, FileNotFoundError) else 'invalid', error=str(error)[:2000])
            if evidence['status'] == 'invalid':
                try:
                    evidence.update(file_identity(exact_file(path)))
                except OBSERVATION_ERRORS:
                    pass

    errors = [port + ': ' + evidence['error'] for port, evidence in ports.items() if 'error' in evidence]
    receipt = TOOLS.get(node['tool'], {}).get('consumer_receipt')
    active['outputs'] = ports
    active['consumption'] = {'status': 'unobserved'}
    if magus_run:
        try:
            active['consumed'] = roadmap_magus.consumption(magus_run, active['inputs'])
            active['consumption'] = {'status': 'passed'}
        except OBSERVATION_ERRORS as error:
            errors.append('Consumption receipt: ' + str(error)[:2000])
            active['consumption'] = {'status': 'failed', 'error': str(error)[:2000]}
            produced.clear()
    elif receipt:
        try:
            exact_file(root / receipt[1])
            proof = consumed(run, active['inputs'], produced.values(), output_root=root)
            if any(type(item['samples']) is not int or item['samples'] < 1 for item in proof):
                raise ValueError('Consumer read receipt requires a positive frame count')
            active['consumed'] = proof
            active['consumption'] = {'status': 'passed'}
        except OBSERVATION_ERRORS as error:
            message = str(error)[:2000]
            errors.append('Consumption receipt: ' + message)
            active['consumption'] = {'status': 'failed', 'error': message}
            produced.clear()
    elif node['tool'] in TOOLS:
        active['consumed'] = []

    state['artifacts'].update(produced)
    active.update(status='failed' if errors else 'passed', run_status=run['status'], reason=' / '.join(errors) or None)
