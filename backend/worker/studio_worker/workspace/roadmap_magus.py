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
    from studio_worker.tools.magus_structure_ops import PORTS,OUTPUT
    if function=='tool' and 'good' in ports:
        from studio_worker.tools import magus_analysis as analysis
        inputs=analysis.ports(len(ports)-1)
        if set(ports)!=set(inputs):raise ValueError('Bind every generation from raw1 and good')
        return {'inputs':inputs,'outputs':{'report':(analysis.REPORT,'json'),'native':(analysis.TEXT,'text')},'files':{},'executable':'magus'}
    if function=='tool' and 'reference' in ports:
        from studio_worker.tools.magus_structure_ops import SLAB_INPUTS
        return {'inputs':SLAB_INPUTS,'outputs':{'structures':('slab.vasp','ase-readable')},'files':{},'executable':'magus'}
    if function=='tool' and 'layers' in ports:
        return {'inputs':{'layers':('Ref/layerslices.traj','ase-traj')},'outputs':{'symmetry':('substrate-symmetry.json','json'),'native-log':('substrate-native.log','text')},'files':{},'executable':'magus'}
    if function in PORTS:
        return {'inputs':PORTS[function],'outputs':{'structures':(OUTPUT[function],'ase-traj')},'files':{},'executable':'magus'}
    if function=='update':
        raise ValueError('Prepare the isolated software update as a separate environment-maintenance job')
    if function=='test':
        from studio_worker.tools.magus_selftest import HTML,SUMMARY
        return {'inputs':{},'outputs':{'report':(SUMMARY,'json'),'html':(HTML,'html')},'files':{},'executable':'magus'}
    if function in magus.utilities.COMMANDS:
        inputs = {'structures':('structures.traj','ase-traj')} if function=='summary' else {}
        return {'inputs':inputs,'outputs':{'report':(magus.utilities.OUT,'text')},'files':{},'executable':'magus'}
    required, optional, _ = magus.PORTS[function]
    inputs = {port:(magus.FILES[port], FORMATS[port]) for port in required | (set(ports) & optional)}
    for port in set(ports) - set(inputs):
        # Each template is a frozen file, not an unrestricted directory upload.
        plane_wave = re.fullmatch(r'vasp-([A-Za-z0-9][A-Za-z0-9_-]{0,48})-(INCAR|KPOINTS)',port)
        if plane_wave and ports[port] in initial:
            inputs[port] = (f'inputFold/{plane_wave[1]}/{plane_wave[2]}','text')
            continue
        dataset = re.fullmatch(r'train-([A-Za-z0-9][A-Za-z0-9_-]{0,48})-xyz',port)
        if dataset and function=='search' and ports[port] in initial:
            inputs[port]=(f'inputFold/{dataset[1]}/train.xyz','extxyz')
            continue
        model = re.fullmatch(r'model-([A-Za-z0-9][A-Za-z0-9_-]{0,48})-nep', port)
        if model and ports[port] in initial:
            inputs[port] = (f'inputFold/{model[1]}/nep.txt', 'nep-model')
            continue
        match = re.fullmatch(r'template-([A-Za-z0-9][A-Za-z0-9_-]{0,48})-(emt|lj|tblite|xtb)', port)
        if not match or ports[port] not in initial:
            raise ValueError('Use template-<jobPrefix>-<emt|lj|tblite|xtb> for a calculator YAML file')
        prefix, calculator = match.groups()
        inputs[port] = (f'inputFold/{prefix}/{calculator}.yaml','yaml')
    outputs=dict(OUTPUTS.get(function,{'report':('report.json','json')}))
    if function=='search':
        training=[file.split('/')[1] for file,_ in inputs.values() if file.endswith('/train.xyz')]
        if len(training)==1:outputs['model']=(f'mlFold/{training[0]}/nep.txt','nep-model')
    return {'inputs':inputs,'outputs':outputs,'files':{},'executable':'magus'}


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
    if function not in (*magus.PORTS,*magus.utilities.COMMANDS,'mutate','tool') or receipt.get('status') != 'passed':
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
                       'sha256':record['sha256'],'bytes_read':record['size'],**({'frames':record['frames']} if 'frames' in record else {})})
    return result
