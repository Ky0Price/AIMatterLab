"""Bind MAGUS roadmap ports to native staged files and verified Worker results."""
import re

from studio_worker.infrastructure.util import stable_file_snapshot
from studio_worker.tools import magus_adapter as magus

OUTPUTS = {'generate': {'structures': ('gen.traj','ase-traj')},
           'calculate': {'calculated': ('out.traj','ase-traj')},
           'search': {'results': ('search-results.json','magus-search-results'), 'log': ('log.txt','text')}}
FORMATS = {'config':'yaml','structures':'ase-traj','log':'text','formula-pool':'text','host-guest-seed':'ase-readable'}


def definition(engine, step, initial):
    function = engine.split('.', 1)[1]
    ports = {item['port']:item['resource'] for item in step['inputs']}
    required, optional, _ = magus.PORTS[function]
    inputs = {port:(magus.FILES[port], FORMATS[port]) for port in required | (set(ports) & optional)}
    for port in set(ports) - set(inputs):
        # Each template is a frozen file, not an unrestricted directory upload.
        match = re.fullmatch(r'template-([A-Za-z0-9][A-Za-z0-9_-]{0,48})-(emt|lj)', port)
        if not match or ports[port] not in initial:
            raise ValueError('Use template-<jobPrefix>-<emt|lj> for a calculator YAML file')
        prefix, calculator = match.groups()
        inputs[port] = (f'inputFold/{prefix}/{calculator}.yaml','yaml')
    return {'inputs':inputs, 'outputs':OUTPUTS.get(function, {'report':('report.json','json')}),
            'files':{}, 'executable':'magus'}


def observation(run, ref, path):
    checked = run['output_validation']
    if path.resolve(strict=True) != path or not path.is_file() or checked['status'] != 'passed':
        raise ValueError('The native MAGUS output is unavailable')
    observed = stable_file_snapshot(path, max_bytes=128 * 1024 * 1024)
    if run['engine'] in magus.DIAGNOSTICS:
        expected = checked['report_sha256']
        facts = {'diagnostic_status':checked['diagnostic_status'],'native_exit_code':run['exit']['exit_code']}
    else:
        record = checked['artifacts'][ref['name']]
        expected = record['sha256']
        facts = {k:record[k] for k in ('frames',) if k in record}
    if observed['sha256'] != expected:
        raise ValueError('MAGUS artifact changed after its native output inspection')
    return {'size':observed['size'],'sha256':expected,'facts':facts}


def queue_result(node, root):
    """Only interpret receipts from the bundled queue program, not similarly named user tools."""
    import json
    from pathlib import Path
    entry = Path(magus.__file__).with_name('magus_queue.py').resolve()
    version = node['version']
    if (version.get('tool_executable') != str(entry) or version.get('tool_executable_sha256') != stable_file_snapshot(entry)['sha256']):
        return None
    path = root / 'magus-receipt.json'
    if path.resolve(strict=True) != path:
        raise ValueError('Replaced MAGUS queue receipt')
    _, data = stable_file_snapshot(path, include_bytes=True, max_bytes=512*1024)
    receipt = json.loads(data)
    function = receipt['function']
    if function not in magus.PORTS or receipt.get('status') != 'passed':
        raise ValueError('Missing successful native MAGUS observation')
    checked = receipt.get('output_validation')
    if checked is None:
        checked = {'status':'passed','diagnostic_status':receipt['diagnostic_status'],
                   'report_sha256':receipt['report_sha256']}
    return {'engine':'magus.'+function,'output_validation':checked,'exit':{'exit_code':receipt['native_exit_code']}}


def consumption(run, inputs):
    result = []
    for port, record in run['output_validation'].get('consumed', {}).items():
        asset = inputs[port]
        if any(record[k] != asset[k] for k in ('sha256','size')):
            raise ValueError('MAGUS inspected trajectory differs from the bound input')
        result.append({'port':port,'resource':asset['resource'],'producer':asset.get('producer'),
                       'sha256':record['sha256'],'bytes_read':record['size'],'frames':record['frames']})
    return result
