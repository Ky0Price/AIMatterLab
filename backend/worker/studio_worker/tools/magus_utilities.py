"""Native work-directory utilities. Pure argv binding; no shell, shared-directory cleanup or installs."""
import math
import re
from pathlib import Path

PIN = 'eff10ec6c1edf641b57fc320883f01ae21b51e5c'
COMMANDS = ('prepare', 'summary', 'clean', 'checkpack', 'test')
NO_INPUTS = ('prepare', 'checkpack', 'clean', 'test', 'update')
OUT = 'native-report.txt'
FIELDS = {
    'prepare': {'var','mol'}, 'checkpack': {'tocheck'}, 'clean': {'force','dry_run'},
    'summary': {'prec','reverse','save','need_sorted','show_number','sorted_by','remove_features',
                'add_features','var','boundary','atoms_type','host_guest_history'},
}


def argv(command, parameters, inputs):
    if command=='test':
        if __package__:from .magus_selftest import selector
        else:from magus_selftest import selector
        if inputs!={}:raise ValueError('Native tests come from the pinned installation, not supplied files')
        selection=selector(parameters)
        return ['test',selection] if 'totest' in parameters else ['test']
    if command not in COMMANDS or not isinstance(parameters, dict) or set(parameters)-FIELDS[command]:
        raise ValueError('Unsupported native MAGUS command options')
    if not isinstance(inputs,dict) or len(inputs)>512:
        raise ValueError('Select individual files for this work-directory snapshot')
    if any(not isinstance(name,str) or len(name)>200 or any(not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.+-]{0,95}', part) for part in name.split('/')) or name.split('/')[0] in (OUT, 'magus-receipt.json','export') for name in inputs):
        raise ValueError('Use relative snapshot filenames, not flags, paths outside the run, or reserved outputs')
    if command in ('prepare','checkpack') and inputs:
        raise ValueError('This native command starts with an empty run directory')
    if command=='summary' and not inputs:
        raise ValueError('Select trajectories or a snapshotted results directory for summary')
    if any(str(parent) in inputs for path in inputs for parent in Path(path).parents):
        raise ValueError('An input file cannot also be an input directory')
    args=[command]
    for name,value in parameters.items():
        flag='--'+name.replace('_','-')
        if name in ('var','mol','force','save','reverse','host_guest_history'):
            if type(value) is not bool:raise ValueError('Boolean required: '+name)
            if value:args.append(flag)
        elif name=='dry_run':
            if type(value) is not bool:raise ValueError('Boolean required: dry_run')
            args.extend([flag,'true' if value else 'false'])
        elif name=='need_sorted':
            # Upstream argparse does not convert strings to bool. Its supported way to disable sorting is -sb None.
            if type(value) is not bool:raise ValueError('Boolean required: need_sorted')
            if not value:
                if 'sorted_by' in parameters:raise ValueError('Choose unsorted output or sorting columns, not both')
                args.extend(['--sorted-by','None'])
        elif name=='show_number' and type(value) is int and 1<=value<=10000:args.extend([flag,str(value)])
        elif name=='prec' and type(value) in (int,float) and math.isfinite(value) and value>0:args.extend([flag,str(value)])
        elif name=='atoms_type' and value in ('bulk','cluster'):args.extend([flag,value])
        elif name=='tocheck' and value in ('calculators','comparators','fingerprints','all'):args.append(value)
        elif name in ('sorted_by','remove_features','add_features','boundary') and isinstance(value,list) and 0<len(value)<=64 and all(isinstance(x,str) and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_().+-]{0,63}',x) for x in value):args.extend([flag,*value])
        else:raise ValueError('Invalid MAGUS option: '+name)
    if command=='summary':
        if parameters.get('host_guest_history'):
            if any(not name.startswith('results/') for name in inputs):raise ValueError('Snapshot the original files under results/ for host–guest history')
            paths=['results']
        else:
            if any(Path(name).suffix.lower() not in ('.traj','.xyz','.extxyz','.vasp','.cif') and Path(name).name not in ('POSCAR','CONTCAR') for name in inputs):
                raise ValueError('Select an ASE structure file for summary')
            paths=sorted(inputs)
        args[1:1]=paths
        if parameters.get('save'):args+=['--outdir','export']
    return args


def force_cleanup(args):
    return bool(args and args[0]=='clean' and '--force' in args and '--dry-run' in args and args[args.index('--dry-run')+1]=='false')


def observe(command, directory, parameters):
    if command=='test':
        if __package__:from .magus_selftest import observe as observe_test
        else:from magus_selftest import observe as observe_test
        return observe_test(directory,parameters)
    import hashlib
    def file(name):
        path=directory/name
        if path.resolve()!=path or not path.is_file() or not 0<path.stat().st_size<=32*1024*1024:
            raise ValueError('Missing or out-of-scope MAGUS artifact: '+name)
        data=path.read_bytes();return {'size':len(data),'sha256':hashlib.sha256(data).hexdigest()}
    artifacts={OUT:file(OUT)}
    if command=='prepare':
        for name in ('input.yaml',*(f'inputFold/Vasp{i}/INCAR' for i in range(1,5))):artifacts[name]=file(name)
    if command=='summary':
        if b'Fail to read ' in (directory/OUT).read_bytes():raise ValueError('Native summary could not read one or more input structures')
        if parameters.get('save'):
            output=directory/'export'
            if output.resolve()!=output or not output.is_dir():raise ValueError('Native summary did not create the requested export')
            for p in output.iterdir():artifacts['export/'+p.name]=file('export/'+p.name)
            if len(artifacts)==1:raise ValueError('Native summary produced no requested files')
    return {'status':'passed','path':OUT,'artifacts':artifacts,'scope':'Native utility output only; not a scientific readiness or convergence test','scientific_status':'not_run'}
