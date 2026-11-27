"""Local CPU MAGUS input and source binding. No installation or scheduler access."""
import hashlib
import json
import os
import re
from pathlib import Path

from studio_worker.infrastructure.util import run_json, stable_file_snapshot
from studio_worker.tools import engine_contracts
from studio_worker.tools.declarations import bind_operation
from studio_worker.tools.source_git_identity import git_identity


ENGINES = tuple(name for name in engine_contracts.CONTRACTS['engines'] if name.startswith('magus.'))
FILES = {'config': 'config.yaml', 'structures': 'structures.traj',
         'formula-pool': 'formula-pool.txt', 'log': 'log.txt', 'host-guest-seed': 'seed.vasp'}
PORTS = {
    'generate': ({'config'}, {'formula-pool', 'host-guest-seed'}, {'number': None, 'workers': 1}),
    'calculate': ({'config', 'structures'}, set(), {'mode': 'relax'}),
    'search': ({'config'}, {'formula-pool'}, {}),
    'validate': ({'config'}, {'structures'}, {'target': 'search'}),
    'doctor': (set(), set(), {'scheduler': 'auto'}),
    'explain-error': ({'log'}, set(), {}),
}
TEMPLATE = re.compile(r'inputFold/[A-Za-z0-9][A-Za-z0-9_-]{0,63}/(?:emt|lj)\.yaml\Z')


def input_byte_limit(name):
    if name == 'structures.traj':
        return 128 * 1024 * 1024
    if name in ('log.txt', 'formula-pool.txt'):
        return 1024 * 1024
    return 128 * 1024
DIGEST = re.compile('[a-f0-9]{64}')
COMMIT = re.compile('[a-f0-9]{40}(?:[a-f0-9]{24})?')


def _valid(value, pattern):
    return isinstance(value, str) and pattern.fullmatch(value) is not None


def source_manifest(environment):
    """Read the exact declaration approved for this registered environment.

    Byte verification is over the same sorted closure as the desktop registry.
    A dirty checkout is not an executable version, even if its manifest matches.
    """
    binding = environment.get('magus_source')
    root_name = environment.get('repositories', {}).get('magus')
    if not isinstance(binding, dict) or not isinstance(root_name, str) or not Path(root_name).is_absolute():
        raise ValueError('Register the inspected MAGUS source and its declaration identity')
    root = Path(root_name)
    commit, expected_manifest, expected = (binding.get(k) for k in ('source_commit', 'manifest_sha256', 'declaration_sha256'))
    files = binding.get('files')
    if (not _valid(commit, COMMIT) or not _valid(expected_manifest, DIGEST) or not _valid(expected, DIGEST)
            or not isinstance(files, list) or not 1 <= len(files) <= 512):
        raise ValueError('Invalid MAGUS declaration binding')
    state = git_identity(root)
    if state['commit'] != commit or state['dirty']:
        raise ValueError('MAGUS source checkout changed or is dirty; select the registered commit')
    identity = hashlib.sha256(f'studio.aimlab-tools/1\0magus\0{commit}\0{expected_manifest}\0'.encode())
    seen, data, total = set(), None, 0
    for item in files:
        if not isinstance(item, dict):
            raise ValueError('Invalid MAGUS declaration file')
        name = item.get('path')
        if (not isinstance(name, str) or not name or len(name) > 240 or '\\' in name or ':' in name
                or any(part in ('', '.', '..') for part in name.split('/')) or any(ord(c) < 32 for c in name)
                or name in seen):
            raise ValueError('Invalid MAGUS declaration file path')
        seen.add(name)
        path = root / name
        if not path.is_file() or path.resolve() != path:
            raise ValueError('Missing or linked MAGUS declaration file: ' + name)
        if name == 'aimlab-tools/manifest.json':
            observed, data = stable_file_snapshot(path, include_bytes=True, max_bytes=1024 * 1024)
            if observed['sha256'] != expected_manifest:
                raise ValueError('MAGUS manifest differs from the registered manifest')
        else:
            observed = stable_file_snapshot(path, max_bytes=8 * 1024 * 1024)
        if observed['sha256'] != item.get('sha256') or observed['size'] != item.get('size'):
            raise ValueError('MAGUS declaration resource changed: ' + name)
        total += observed['size']
        if total > 32 * 1024 * 1024:
            raise ValueError('MAGUS declaration closure exceeds the byte budget')
        identity.update(f'{name}\0{observed["size"]}\0{observed["sha256"]}\n'.encode())
    if data is None or identity.hexdigest() != expected:
        raise ValueError('MAGUS declaration closure differs from the registered version')
    manifest = json.loads(data)
    if manifest.get('schema_version') != 1 or manifest.get('id') != 'magus':
        raise ValueError('Unsupported MAGUS declaration identity')
    return root, manifest


def _input_ports(function, inputs, parameters):
    required, optional, defaults = PORTS[function]
    templates = set(inputs) - {FILES[port] for port in required | optional}
    allow_templates = function in ('search', 'calculate') or (function == 'validate' and parameters['target'] != 'generate')
    if templates and (not allow_templates or not all(TEMPLATE.fullmatch(name) for name in templates)):
        raise ValueError('Unsupported MAGUS inputs; stage only exact port filenames and selected EMT/LJ templates')
    if function in ('search', 'calculate') and not templates:
        raise ValueError('Snapshot the calculator YAML files under inputFold/<jobPrefix>/')
    if function == 'validate' and ('structures.traj' in inputs) != (parameters['target'] == 'calculate'):
        raise ValueError('Supply structures.traj only for MAGUS validate calculate')
    missing = {FILES[port] for port in required} - set(inputs)
    if missing:
        raise ValueError('Missing MAGUS inputs: ' + ', '.join(sorted(missing)))
    return {port: FILES[port] for port in required | optional if FILES[port] in inputs}


def prepare(engine, spec, environment):
    """Bind a checked declaration to exact run filenames and supported CPU flags."""
    rule = engine_contracts.rule(engine)
    function = rule['aimlab_function_id']
    root, manifest = source_manifest(environment)
    matches = [fn for fn in manifest['functions'] if fn['id'] == function and fn.get('engine', engine) == engine]
    if len(matches) != 1 or matches[0].get('operation', {}).get('command') != rule['declaration_command']:
        raise ValueError('MAGUS declaration does not match the production CLI contract')
    executables(environment)
    supplied = spec.get('parameters', {})
    defaults = PORTS[function][2]
    if not isinstance(supplied, dict) or set(supplied) - set(defaults):
        raise ValueError('Unsupported MAGUS parameters for ' + function)
    parameters = {**{key: value for key, value in defaults.items() if value is not None}, **supplied}
    choices = {'mode': ('scf', 'relax'), 'target': ('generate', 'calculate', 'search'), 'scheduler': ('auto', 'none')}
    for key, value in parameters.items():
        if key in choices and value not in choices[key]:
            raise ValueError('Unsupported local CPU MAGUS parameter: ' + key)
        if key in ('number', 'workers') and (type(value) is not int or not 1 <= value <= (1000 if key == 'number' else 2)):
            raise ValueError('MAGUS generation parameter is outside the supported CPU range: ' + key)
    if function == 'doctor':
        # A local CPU probe must not discover/contact a cluster scheduler.
        parameters['scheduler'] = 'none'
    inputs = _input_ports(function, spec['inputs'], parameters)
    return bind_operation({'function': {**matches[0], 'engine': engine}, 'repository': str(root), 'tool_id': 'magus'},
                          {'inputs': spec['inputs'], 'parameters': parameters}, environment, input_bindings=inputs)['argv']


def executables(environment):
    paths = environment.get('executables', {})
    values = [paths.get(name) for name in ('magus', 'python')]
    if any(not isinstance(value, str) or not Path(value).is_absolute()
           or not Path(value).is_file() or not os.access(value, os.X_OK) for value in values):
        raise ValueError('Register absolute MAGUS and Python executables from the same environment')
    magus, python = map(Path, values)
    # The supported installation is the console script created by pip in the
    # registered virtual environment. Do not accept arbitrary shell wrappers.
    if magus.resolve() != magus or magus.parent != python.parent:
        raise ValueError('Use the MAGUS console script from the selected Python environment')
    with magus.open('rb') as stream:
        shebang = stream.readline(4096).rstrip(b'\n')
    expected = b'#!' + os.fsencode(python)
    if shebang != expected:
        raise ValueError('MAGUS console script must point to the registered Python (use a venv path without whitespace)')
    return str(magus), str(python)


def process_environment(environment, process_env):
    value = process_env(environment, '')
    # Do not import other registered engines or ambient PYTHONPATH packages into MAGUS.
    value.pop('PYTHONPATH', None)
    value.pop('PYTHONHOME', None)
    value['PYTHONNOUSERSITE'] = '1'
    for name in ('OMP_NUM_THREADS', 'MKL_NUM_THREADS', 'OPENBLAS_NUM_THREADS', 'NUMEXPR_NUM_THREADS'):
        value[name] = '1'
    return value


def probe(engine, environment, scientific, process_env):
    root, _ = source_manifest(environment)
    executable, python = executables(environment)
    env = process_environment(environment, process_env)
    # Only the worker package is needed to load the existing probe entrypoint.
    env['PYTHONPATH'] = str(scientific.parent.parent)
    report = run_json(python, scientific, 'probe', {'engine': engine, 'repositories': {'magus': str(root)}},
                      env, timeout=45)
    modules = report.get('modules', {})
    actual = modules.get('magus', {}).get('file')
    if (report.get('executable') != python or not isinstance(actual, str)
            or not Path(actual).resolve().is_relative_to(root / 'magus')
            or any(modules.get(name, {}).get('status') != 'passed' for name in report['scope']['modules'])):
        raise ValueError('MAGUS runtime imports are missing or differ from the registered editable source')
    report['native_runtime'] = {'status': 'passed', 'executable': executable,
                                'sha256': stable_file_snapshot(executable, max_bytes=65536)['sha256'],
                                'scope': 'MAGUS console script in the selected Python environment'}
    return report


def validate_input(engine, spec, environment, directory, process_environment):
    python = executables(environment)[1]
    report = run_json(python, Path(__file__).with_name('magus_cpu_input.py'), 'inspect',
                      {'function': engine.split('.', 1)[1], 'parameters': spec.get('parameters', {}),
                       'directory': str(directory)}, process_environment, timeout=20)
    if report.get('status') != 'passed':
        raise ValueError(report.get('message') or 'MAGUS CPU input check failed')
    return {**report, 'scientific_status': 'not_run'}


DIAGNOSTICS = {'magus.doctor', 'magus.validate', 'magus.explain-error'}


def runtime_identity(environment):
    executable, python = executables(environment)
    config = Path(python).parent.parent / 'pyvenv.cfg'
    if not config.is_file():
        raise ValueError('Register MAGUS in a dedicated Python virtual environment')
    names = {'cli': Path(executable), 'python': Path(python).resolve(), 'venv': config}
    result = {'files': {key: {'path': str(path), 'sha256': stable_file_snapshot(path, max_bytes=128 * 1024 * 1024)['sha256']}
                        for key, path in names.items()},
              'contract_sha256': hashlib.sha256(json.dumps({name: engine_contracts.rule(name) for name in ENGINES}, sort_keys=True).encode()).hexdigest()}
    modules = environment.get('magus_observed_modules', {})
    for key, expected in modules.items():
        path = Path(expected['path'])
        if not path.is_file() or path.resolve() != path or stable_file_snapshot(path, max_bytes=128 * 1024 * 1024)['sha256'] != expected['sha256']:
            raise ValueError('Observed MAGUS module changed; reverify the environment: ' + key)
    if modules:
        result['modules'] = modules
    installed = environment.get('magus_registered_runtime')
    if installed is not None and result != installed:
        raise ValueError('Registered MAGUS executable or contract changed; reverify the environment')
    return result


def verify_runtime(run):
    environment = run['environment_snapshot']
    source_manifest(environment)
    if runtime_identity(environment) != run.get('magus_runtime'):
        raise ValueError('MAGUS runtime identity changed; prepare a new reviewed run')


def verify_staged_inputs(run, directory):
    for item in run['snapshots']:
        path = directory / item['name']
        if path.resolve() != path or stable_file_snapshot(path)['sha256'] != item['sha256']:
            raise ValueError('MAGUS staged input changed: ' + item['name'])


def completion(run, directory, exit_code, process_environment):
    engine = run['engine']
    if engine in DIAGNOSTICS:
        path = directory / 'report.json'
        if path.resolve() != path:
            raise ValueError('Linked MAGUS diagnostic report refused')
        digest, content = stable_file_snapshot(path, include_bytes=True, max_bytes=512 * 1024)
        report = json.loads(content)
        verdict = report.get('status') if isinstance(report, dict) else None
        expected = {'magus.doctor': ('passed', 0), 'magus.validate': ('passed', 0),
                    'magus.explain-error': ('matched', 1)}[engine]
        if (verdict, exit_code) != expected or (engine == 'magus.explain-error' and not report.get('matches')):
            raise ValueError(f'MAGUS diagnostic did not pass: {verdict}, exit {exit_code}')
        return {'status': 'passed', 'scope': 'Diagnostic report and native exit code only',
                'report_sha256': digest['sha256'], 'diagnostic_status': verdict, 'scientific_status': 'not_run'}
    if exit_code != 0:
        raise ValueError(f'MAGUS exited with code {exit_code}')
    python = executables(run['environment_snapshot'])[1]
    observation = run_json(python, Path(__file__).with_name('magus_cpu_output.py'), 'inspect',
                           {'engine': engine, 'parameters': run.get('parameters', {}), 'directory': str(directory)},
                           process_environment, timeout=30)
    if observation.get('status') != 'passed':
        raise ValueError('MAGUS output inspection did not pass')
    return observation
