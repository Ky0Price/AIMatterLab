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
    if not isinstance(value, dict) or not fields<=set(value)<=fields|{'vasp','trainer','pw','lmp','dftb','programs'}:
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
    if 'programs' in value:
        from studio_worker.tools.magus_external import programs
        environment['magus_programs']=programs(value['programs'])
    if 'dftb' in value:
        raw=value['dftb']
        if not isinstance(raw,str) or not raw.startswith('/') or len(raw)>4096 or any(c in raw for c in '\r\n\0'):raise ValueError('Select the absolute path to the DFTB+ executable')
        environment['magus_dftb']=str(Path(raw).resolve(strict=True))
    if 'lmp' in value:
        raw=value['lmp']
        if not isinstance(raw,str) or not raw.startswith('/') or len(raw)>4096 or any(c in raw for c in '\r\n\0'):raise ValueError('Select the absolute path to the LAMMPS executable')
        environment['magus_lammps']=str(Path(raw).resolve(strict=True))
    if 'pw' in value:
        import os
        raw=value['pw']
        if not isinstance(raw,str) or not raw.startswith('/') or len(raw)>4096 or any(c in raw for c in '\r\n\0'):raise ValueError('Select the existing absolute Quantum ESPRESSO pw.x path')
        path=Path(raw).resolve(strict=True)
        if not path.is_file() or not os.access(path,os.X_OK):raise ValueError('The selected pw.x is not executable')
        environment['magus_qe']=str(path)
    if 'trainer' in value:
        import os
        raw=value['trainer']
        if not isinstance(raw,str) or not raw.startswith('/') or any(c in raw for c in '\r\n\0') or len(raw)>4096:
            raise ValueError('Select an existing NEP training executable on this resource')
        exe=Path(raw).resolve(strict=True)
        if not exe.is_file() or not os.access(exe,os.X_OK):raise ValueError('NEP trainer is not executable')
        environment['magus_trainer']=str(exe)
    if 'vasp' in value:
        import os
        settings=value['vasp']
        if not isinstance(settings,dict) or set(settings)!={'executable','potentials'}:
            raise ValueError('Select a licensed VASP binary and PAW library directory')
        for option,raw in settings.items():
            if not isinstance(raw,str) or not raw.startswith('/') or not 0<len(raw)<=4096 or any(c in raw for c in '\r\n\0'):
                raise ValueError('Use absolute VASP paths on the selected resource')
            path=Path(raw).resolve(strict=True)
            if option=='executable' and (not path.is_file() or not os.access(path,os.X_OK)) or option=='potentials' and not path.is_dir():
                raise ValueError('Invalid VASP binary or PAW directory: '+option)
            environment.setdefault('magus_vasp',{})[option]=str(path)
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
            'scope': 'Existing local MAGUS runtime observed; installation, project grants and functional tests are separate'}
