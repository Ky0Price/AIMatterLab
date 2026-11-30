"""Bind options of the pinned read-only MAGUS validator. Never launch a calculator."""
import json
from pathlib import Path
import re

OPTIONS = {
    'generate': ('number', 'num_workers', 'chunk_size', 'output_file'),
    'calculate': ('mode', 'pressure', 'output_file'),
    'search': ('use_ml', 'use_parallel', 'restart', 'use_smfr'),
}


def bind(parameters, inputs):
    target = parameters.get('target', 'search')
    if not isinstance(target, str) or target not in OPTIONS or set(parameters) - {'target', *OPTIONS[target]}:
        raise ValueError('Use the native validation options for the selected target')
    args = []
    for name in OPTIONS[target]:
        if name not in parameters:
            continue
        value = parameters[name]
        flag = '--' + name.replace('_', '-')
        if name in OPTIONS['search']:
            if type(value) is not bool:
                raise ValueError('Expected a boolean for ' + flag)
            if value:
                args.append(flag)
            continue
        if name == 'mode':
            valid = value in ('scf', 'relax')
        elif name == 'output_file':
            valid = isinstance(value, str) and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,127}', value)
        else:
            valid = type(value) is int and (name == 'pressure' or value > 0)
        if not valid:
            raise ValueError('Invalid native validation option: ' + flag)
        args.extend([flag, str(value)])
    if 'formula-pool.txt' in inputs:
        if target == 'calculate':
            raise ValueError('The calculate validator does not use a formula pool')
        args.extend(['--formula-pool', 'formula-pool.txt'])
    return args


def queue_options(target, text, inputs):
    if not isinstance(text, str) or len(text)>1024:
        raise ValueError('Expected a bounded validation options object')
    options = json.loads(text)
    if not isinstance(options, dict) or 'target' in options:
        raise ValueError('The validation target is fixed by the selected operation')
    params = {'target':target, **options}
    return params, ['validate',target,*(['structures.traj'] if target=='calculate' else []),'-i','config.yaml','--json',*bind(params,inputs)]


def validate_files(params, names):
    """Allow diagnostic data, not additional programs, outputs or dispatcher control files."""
    target = params.get('target', 'search')
    names = set(names)
    required = {'config.yaml'} | ({'structures.traj'} if target=='calculate' else set())
    optional = {'formula-pool.txt'} if target!='calculate' else set()
    if target=='search' and params.get('restart') is True:
        optional |= {'log.txt','results/best.traj','results/good.traj','results/search_formula_pool','results/search_formula_pool.json'}
    assets = re.compile(r'(?:inputFold|blocks|Ref)(?:/[A-Za-z0-9][A-Za-z0-9_.+\-]{0,99}){1,8}')
    if len(names)>128 or required-names or any(not assets.fullmatch(n) for n in names-required-optional):
        raise ValueError('Bind the target configuration, structures and relative diagnostic assets under inputFold/, blocks/ or Ref/')


def check_paths(config, directory):
    """Constrain paths actually read by the pinned validator; missing in-project data remains a native finding."""
    root = Path(directory).resolve(strict=True)
    def within(value):
        if isinstance(value, str) and (Path(value).is_absolute() or not (root/value).resolve().is_relative_to(root)):
            raise ValueError('MAGUS validation inputs must stay in the staged project directory')
    def visit(values):
        if not isinstance(values, dict):
            return
        for key, value in values.items():
            if key in ('inputMols','input_mols','mol_graphs','jobPrefix','job_prefix','workDir','work_dir'):
                for path in value if isinstance(value,list) else [value]:
                    within(path)
                    if key in ('jobPrefix','job_prefix') and isinstance(path,str) and not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.+-]{0,99}',path):
                        raise ValueError('Use a stage name under inputFold/ for native validation')
            if key in ('check_mol_info','checkMolInfo','MainCalculator','MLCalculator'):
                visit(value)
    visit(config)


def queue_reports(run):
    entry = str(Path(__file__).with_name('magus_validate_queue.py').resolve())
    argv = run.get('command') or []
    version = (run.get('bound_invocation') or {}).get('version', {})
    if version.get('tool_executable')==entry and len(argv)==4 and argv[1]==entry and argv[2] in OPTIONS:
        return ('simulation/report.json','simulation/magus-receipt.json')
    return ()


if __name__=='__main__':
    import sys
    from magus_cpu_input import mapping
    request = json.load(sys.stdin)
    root = Path(request['directory']).resolve(strict=True)
    check_paths(mapping(root/'config.yaml', None), root)
    print(json.dumps({'status':'passed','scope':'Staged configuration paths for native input preflight','scientific_status':'not_run'}))
