"""Human-only registration of one existing, inspected local CPU MAGUS environment."""
import copy
import hashlib
from pathlib import Path

from studio_worker.compute.runtime_guides import RuntimeGuides, fingerprint
from studio_worker.compute.ssh_service import require_local_execution
from studio_worker.tools.adapters import Adapter
from studio_worker.tools.magus_adapter import runtime_identity, source_manifest


def configure(service, value):
    require_local_execution(service)
    fields = {'name', 'source_root', 'python', 'magus_source'}
    if not isinstance(value, dict) or set(value) != fields:
        raise ValueError('Select a checked MAGUS source and an existing local Python environment')
    name = value['name']
    python = value['python']
    root = value['source_root']
    if not isinstance(name, str) or not name.strip() or len(name) > 120:
        raise ValueError('A bounded MAGUS environment name is required')
    for path in (python, root):
        if (not isinstance(path, str) or not path.startswith('/') or len(path) > 4096
                or '\\' in path or any(char in path for char in '\0\r\n')
                or any(part in ('', '.', '..') for part in path[1:].split('/'))):
            raise ValueError('Explicit canonical Linux source and Python paths are required')
    environment = {'name': name.strip(), 'provider': 'wsl', 'repositories': {'magus': root},
                   'executables': {'python': python, 'magus': str(Path(python).with_name('magus'))},
                   'magus_source': copy.deepcopy(value['magus_source'])}
    before = runtime_identity(environment)
    report = Adapter('magus.doctor').probe(environment)
    source_manifest(environment)
    if before != runtime_identity(environment):
        raise ValueError('MAGUS environment changed during verification')
    environment['magus_observed_modules'] = {
        key:{'path': str(Path(item['file']).resolve()), 'sha256': item['source_sha256']}
        for key, item in report['modules'].items()
    }
    # New identities receive new registrations; equal retries do not overwrite
    # a different registration or propagate project permissions.
    environment['magus_registered_runtime'] = runtime_identity(environment)
    environment['id'] = 'magus-' + hashlib.sha256(fingerprint(environment).encode()).hexdigest()[:32]
    guides = RuntimeGuides(service.root / 'runtime-guides')
    with service.store.lock:
        previous = next((item for item in service.store.list('environment') if item['id'] == environment['id']), None)
        if previous is not None and previous != environment:
            raise ValueError('MAGUS registration identity already exists with different configuration')
        facts = guides.record(environment, 'magus.doctor', report)
        if facts['state'] != 'observed':
            raise ValueError('Selected MAGUS runtime did not pass its environment observation')
        attached = previous or service.register_environment(environment, _verified_magus=True)
        receipt = guides.read(attached, 'magus.doctor')
    return {'status': receipt['status'], 'environment_id': attached['id'], 'name': attached['name'],
            'source_commit': value['magus_source']['source_commit'],
            'declaration_sha256': value['magus_source']['declaration_sha256'],
            'receipt': receipt.get('receipt'), 'tests': 'not_run',
            'scope': 'Existing local CPU runtime observed; installation, project grants and functional tests are separate'}
