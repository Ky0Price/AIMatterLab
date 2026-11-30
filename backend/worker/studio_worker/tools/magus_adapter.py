"""Local CPU MAGUS input and source binding. No installation or scheduler access."""
import hashlib
import json
import os
import re
from pathlib import Path

from studio_worker.infrastructure.util import run_json, stable_file_snapshot
from studio_worker.tools import engine_contracts, magus_utilities as utilities, magus_phase_plan as phase_plan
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
TEMPLATE = re.compile(r'inputFold/[A-Za-z0-9][A-Za-z0-9_-]{0,63}/(?:(?:emt|lj|tblite|xtb|quip|ani|dftb|mattersim_setting)\.yaml|(?:potential|gap)\.xml|msim_pot\.pth|nep\.txt|train\.xyz|INCAR|KPOINTS|in\.scf|potential\.eam\.alloy|[CH]-[CH]\.skf|pw\.(?:scf|relax)|[A-Za-z0-9][A-Za-z0-9_.+-]{0,95}\.(?i:upf))\Z')


def input_byte_limit(name):
    if name.startswith('Seeds/'):
        from .magus_search_seeds import LIMIT
        return LIMIT
    if name=='shared-train.cfg' or name.endswith(('/pot.mtp','.cfg','.xml','.top','.itp','.data','.lmp','.xyz','.traj')):return 128*1024*1024
    if name.endswith('.skf'):return 16*1024*1024
    if name.lower().endswith(('.upf','.orb','.psf','/potential.eam.alloy')):return 32*1024*1024
    if name.endswith(('.traj','.xyz','.extxyz','.vasp','.cif','/nep.txt','/msim_pot.pth')):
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
    if function=='validate':
        from .magus_validate_options import validate_files
        validate_files(parameters, inputs)
        return {port: FILES[port] for port in required | optional if FILES[port] in inputs}
    templates = set(inputs) - {FILES[port] for port in required | optional}
    if function=='generate' and any(name.startswith('blocks/') for name in templates):
        block_pattern=r'blocks/[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.xyz'
        if 'seed.vasp' in inputs or len(templates)>16 or not all(re.fullmatch(block_pattern,n) for n in templates):raise ValueError('Bind up to 16 project molecule XYZ files under blocks/, without a host–guest seed')
        templates=set()
    allow_templates = function in ('search', 'calculate')
    if templates and (not allow_templates or not all(TEMPLATE.fullmatch(name) for name in templates)):
        raise ValueError('Unsupported MAGUS inputs; stage the declared inputs, calculator templates or selected NEP model')
    if function in ('search', 'calculate') and not templates and not parameters.get('kim_model') and not (function=='calculate' and parameters.get('chgnet_device')):
        raise ValueError('Snapshot the calculator YAML files under inputFold/<jobPrefix>/')
    missing = {FILES[port] for port in required} - set(inputs)
    if missing:
        raise ValueError('Missing MAGUS inputs: ' + ', '.join(sorted(missing)))
    return {port: FILES[port] for port in required | optional if FILES[port] in inputs}


def prepare(engine, spec, environment):
    """Bind a checked declaration to exact run filenames and supported CPU flags."""
    rule = engine_contracts.rule(engine)
    if rule.get('native_command'):
        source_manifest(environment)
        if environment['magus_source']['source_commit'] != utilities.PIN:
            raise ValueError('This native operation requires the pinned MAGUS interface version')
        from . import magus_structure_ops as structures
        command=rule['native_command']
        if command=='update':
            from .magus_update import flags
            if spec['inputs']!={}:raise ValueError('Update uses the registered Git source only')
            return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name('magus_update.py')),'--build',environment['repositories']['magus'],*flags(spec.get('parameters',{}))]
        if command=='summary' and phase_plan.selected(spec.get('parameters')):
            from . import magus_ternary_summary as ternary
            args=utilities.argv(command,ternary.options(spec['parameters'],spec['inputs']),spec['inputs']);return [executables(environment)[1],'-I','-B',str(Path(ternary.__file__)),*args]
        binder=structures if command in structures.PORTS else utilities
        return [executables(environment)[0], *binder.argv(command,spec.get('parameters',{}),spec['inputs'])]
    function = rule['aimlab_function_id']
    root, manifest = source_manifest(environment)
    matches = [fn for fn in manifest['functions'] if fn['id'] == function and fn.get('engine', engine) == engine]
    if len(matches) != 1 or matches[0].get('operation', {}).get('command') != rule['declaration_command']:
        raise ValueError('MAGUS declaration does not match the production CLI contract')
    executables(environment)
    supplied = spec.get('parameters', {})
    defaults = PORTS[function][2]
    if isinstance(supplied,dict) and 'stage_chain' in supplied:
        from . import magus_stage_plan as stages
        plan=stages.binding(function,supplied);seeds=sorted(n for n in spec['inputs'] if n.startswith('Seeds/'))
        names={n for n,_ in stages.ports(plan,seeds).values()}
        if set(spec['inputs'])!=names or environment['magus_source']['source_commit']!=stages.COMMIT:raise ValueError('Bind every selected stage file from this project to the pinned native connector')
        ports={k:n for k,(n,_) in stages.ports(plan).items() if k in ('config','structures','formula-pool')}
        p={'mode':plan['mode']} if function=='calculate' else {}
        call=bind_operation({'function':{**matches[0],'engine':engine},'repository':str(root),'tool_id':'magus'},{'inputs':spec['inputs'],'parameters':p},environment,input_bindings=ports)
        if call['argv'][1:]!=stages.native_args(plan):raise ValueError('The staged operation differs from the reviewed native declaration')
        return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name(stages.DRIVER)),'local',function,plan['mode'],supplied['stage_chain'],*(['pool'] if plan.get('stage_pool') else []),*(['--seed-files',*seeds] if seeds else [])]
    if isinstance(supplied,dict) and 'native_plugin' in supplied:
        from . import magus_native_plan as native
        op=native.operation(function,supplied);native.filenames(function,spec['inputs'])
        if 'bwrap' not in (environment.get('magus_registered_runtime') or {}).get('programs',{}):raise ValueError('Register bwrap for this offline native plugin allocation')
        return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name(native.DRIVER)),'local',function,op['device'],json.dumps(supplied,sort_keys=True),str(root)]
    if isinstance(supplied,dict) and 'fit_plugin' in supplied:
        from . import magus_fit_plan as fit
        plugin,device=fit.operation(supplied);key=fit.PROGRAM[plugin]
        if function!='calculate' or environment['magus_source']['source_commit']!=utilities.PIN or key not in (environment.get('magus_registered_runtime') or {}).get('programs',{}):raise ValueError('Register '+key+' for this pinned MAGUS training environment')
        if set(spec['inputs'])!={n for n,_ in fit.ports(plugin).values()}:raise ValueError('Bind fit.yaml and the label files for the chosen trainer')
        return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name(fit.DRIVER)),'local',plugin,device,str(root)]
    if isinstance(supplied,dict) and 'dataset_plugin' in supplied:
        from . import magus_dataset_plan as ds
        plugin,previous=ds.operation(supplied)
        if function!='calculate' or environment['magus_source']['source_commit']!=ds.COMMIT or set(spec['inputs'])!={n for n,_ in ds.ports(previous,plugin).values()}:raise ValueError('Select the pinned dataset method and bind the project label files for this operation')
        return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name(ds.DRIVER)),'local',*ds.args(plugin,previous),str(root)]
    if isinstance(supplied,dict) and 'mtp_shared' in supplied:
        from . import magus_mtp_shared as shared
        action=shared.action_for(supplied)
        if function!='calculate' or environment['magus_source']['source_commit']!=shared.COMMIT or 'mlp' not in (environment.get('magus_registered_runtime') or {}).get('programs',{}):raise ValueError('Register MLIP mlp for the pinned MAGUS calculate environment')
        if set(spec['inputs'])!={n for n,_ in shared.ports(action).values()}:raise ValueError('Bind the exact project files for the selected shared MTP operation')
        # Only prediction enters CLI SCF. Other operations invoke connector methods directly.
        if action in shared.PREDICTIONS:
            call=bind_operation({'function':{**matches[0],'engine':engine},'repository':str(root),'tool_id':'magus'},{'inputs':spec['inputs'],'parameters':{'mode':'scf'}},environment,input_bindings={'config':'config.yaml','structures':'structures.traj'})
            if call['argv'][1:]!=shared.ARGV:raise ValueError('Native single-point declaration changed')
        return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name(shared.DRIVER)),'local',action]
    if function=='calculate' and isinstance(supplied,dict) and 'external_backend' in supplied:
        from . import magus_external as external
        backend=supplied['external_backend'];mode=supplied.get('mode','relax')
        if set(supplied)-{'external_backend','mode'}-({'model_device'} if backend in external.cards.DEEPMD else set()) or supplied.get('model_device','cpu') not in ('cpu','cuda') or environment['magus_source']['source_commit']!=utilities.PIN or external.program_key(backend) not in (environment.get('magus_registered_runtime') or {}).get('programs',{}):
            raise ValueError('Choose a registered external program in the pinned MAGUS environment')
        if backend in external.cards.DEEPMD and not environment['magus_registered_runtime']['programs']['dp'].get('deepmd'):raise ValueError('Select an environment registered with its DeePMD frozen-graph catalog')
        ports=external.file_map(backend,spec['inputs'])
        declared=bind_operation({'function':{**matches[0],'engine':engine},'repository':str(root),'tool_id':'magus'}, {'inputs':spec['inputs'],'parameters':{'mode':mode}},environment,input_bindings=ports)
        if declared['argv'][1:]!=external.native_args(backend,mode):raise ValueError('Native calculate declaration differs from the external binding')
        return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name(external.DRIVER)),'local-cuda' if supplied.get('model_device')=='cuda' else 'local',backend,mode]
    if function=='validate':
        from .magus_validate_options import bind
        if not isinstance(supplied,dict):raise ValueError('Use structured MAGUS validation parameters')
        target=supplied.get('target','search');files=spec['inputs'];extra=bind(supplied,files)
        if extra and environment['magus_source']['source_commit']!=utilities.PIN:raise ValueError('Native validation options require the pinned MAGUS interface')
        ports=_input_ports(function,files,{**supplied,'target':target})
        declared=bind_operation({'function':{**matches[0],'engine':engine},'repository':str(root),'tool_id':'magus'},{'inputs':files,'parameters':{'target':target}},environment,input_bindings=ports)
        return declared['argv']+extra
    extras={'calculate':{'pressure','pressure_report','kim_model','kim_variable_cell','chgnet_device'},'generate':{'chunk_size'},'search':{'kim_model','kim_variable_cell','binary_hull','use_ml','train_nep','use_smfr','use_parallel','num_para_generator','num_para_calc'}}.get(function,set())
    if not isinstance(supplied,dict):raise ValueError('Use structured MAGUS parameters')
    native={k:v for k,v in supplied.items() if k in extras};supplied={k:v for k,v in supplied.items() if k not in extras}
    if native and environment['magus_source']['source_commit']!=utilities.PIN:raise ValueError('Native options require the pinned interface version')
    extra_argv=[]
    if native.get('use_parallel') is True:
        from .magus_pamagus import options
        options(native,2)
        if native.get('use_ml') or native.get('train_nep') or spec.get('magus_restart'):raise ValueError('Use PaMagus as a separate fresh search, not ML or continuation')
        extra_argv.append('--use-parallel')
    for key,val in native.items():
        if key=='use_parallel' and type(val) is bool or key in ('num_para_generator','num_para_calc') and native.get('use_parallel') is True:continue
        if key=='binary_hull' and val is True:
            if set(native)!={'binary_hull'} or spec.get('magus_restart') or not any(n.endswith('/emt.yaml') for n in spec['inputs']):raise ValueError('Use the binary hull receipt with a fresh serial EMT search')
        elif key=='use_smfr' and type(val) is bool:
            if val:
                if spec.get('magus_restart') or native.get('use_ml') or native.get('use_parallel') or 'formula-pool.txt' not in spec['inputs']:raise ValueError('Select a fresh serial SMFR search and bind formula-pool.txt; its tracker and fragment state are separate')
                extra_argv.append('--use-smfr')
        elif key=='use_ml' and type(val) is bool:
            if val:extra_argv.append('--use-ml')
        elif key=='train_nep' and val is True and native.get('use_ml') is True:
            if not environment.get('magus_trainer'):raise ValueError('Register the GPUMD NEP trainer in this MAGUS environment')
        elif key=='chgnet_device' and val in ('cpu','cuda') and supplied.get('mode') in ('scf','relax'):
            if set(spec['inputs'])!={'config.yaml','structures.traj'} or set(native)-{'pressure','chgnet_device'}:raise ValueError('Select only the native bundled CHGNet model with config and structures')
        elif key=='kim_variable_cell' and val is True and native.get('kim_model') and supplied.get('mode','relax')=='relax':continue
        elif key=='kim_model' and isinstance(val,str) and len(val)<=220 and re.fullmatch(r'[A-Za-z][A-Za-z0-9_]*__MO_[0-9]{12}_[0-9]{3}',val):
            if function=='search':
                if spec.get('magus_restart') or set(native)-{'kim_model','kim_variable_cell'} or set(spec['inputs'])!={'config.yaml'}:raise ValueError('Use a fresh independent fixed-composition KIM search with project config.yaml')
            elif set(spec['inputs'])!={'config.yaml','structures.traj'}:raise ValueError('The native KIM plugin uses the installed Portable Model, not calculator template files')
        elif key=='pressure_report' and val is True and supplied.get('mode')=='scf' and set(native)<={'pressure','pressure_report'}:continue
        elif key=='pressure' and type(val) is int:extra_argv.extend(['--pressure',str(val)])
        elif key=='chunk_size' and type(val) is int and val>0:extra_argv.extend(['--chunk-size',str(val)])
        else:raise ValueError('Invalid native MAGUS option: '+key)
    if set(supplied) - set(defaults):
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
    if 'magus_restart' in spec:
        if function!='search' or not spec.get('parent_run') or native.get('train_nep') or environment['magus_source']['source_commit']!=utilities.PIN:raise ValueError('Unsupported MAGUS continuation')
        # Native checkpoints are working-directory state, not config/CLI input ports.
        spec={**spec,'inputs':{n:p for n,p in spec['inputs'].items() if n not in spec['magus_restart']['files']}}
        extra_argv.append('--restart')
    inputs = _input_ports(function, spec['inputs'], {**parameters,**native})
    argv = bind_operation({'function': {**matches[0], 'engine': engine}, 'repository': str(root), 'tool_id': 'magus'},
                          {'inputs': spec['inputs'], 'parameters': parameters}, environment, input_bindings=inputs)['argv'] + extra_argv
    if native.get('pressure_report'):
        templates=[n for n in spec['inputs'] if n.endswith(('/emt.yaml','/lj.yaml'))]
        if len(templates)!=1 or set(spec['inputs'])!={'config.yaml','structures.traj',templates[0]}:raise ValueError('Bind one EMT or LJ template to a pressure-resolved single-point calculation')
        return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name('magus_pressure.py')),*argv[1:]]
    if any(n.endswith(('/dftb.yaml','.skf')) for n in spec['inputs']):
        if function!='calculate' or parameters['mode']!='scf' or not environment.get('magus_dftb') or set(native)-{'pressure'} or environment['magus_source']['source_commit']!=utilities.PIN:raise ValueError('Select the registered DFTB+ single-point calculation with ordered SKF files')
        return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name('magus_dftb.py')),*argv[1:]]
    ani=[n for n in spec['inputs'] if n.endswith('/ani.yaml')]
    if ani:
        if function!='calculate' or parameters['mode']!='scf' or set(spec['inputs'])!={'config.yaml','structures.traj',ani[0]} or len(ani)!=1 or native or environment['magus_source']['source_commit']!=utilities.PIN:raise ValueError('Select the fixed ANI-1ccx molecular single-point stage with its empty settings mapping')
        return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name('magus_ani.py')),*argv[1:]]
    quip=[n for n in spec['inputs'] if n.endswith(('/potential.xml','/gap.xml','/quip.yaml'))]
    if quip:
        folder=quip[0].rsplit('/',1)[0];gap=any(n.endswith('/gap.xml') for n in quip);expected={folder+('/gap.xml' if gap else '/potential.xml'),folder+'/quip.yaml','config.yaml','structures.traj'}
        if set(spec['inputs'])!=expected or function!='calculate' or parameters['mode']!='scf' or set(native)-{'pressure'} or environment['magus_source']['source_commit']!=utilities.PIN:raise ValueError('Bind one QUIP settings file and its model XML to a serial single-point stage')
        return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name('magus_gap.py' if gap else 'magus_quip.py')),*argv[1:]]
    eam=[n for n in spec['inputs'] if n.endswith('/potential.eam.alloy')]
    if eam and (len(eam)!=1 or set(spec['inputs'])!={'config.yaml','structures.traj',eam[0],eam[0].rsplit('/',1)[0]+'/in.scf'}):raise ValueError('Bind the EAM/alloy potential and its in.scf under the same LAMMPS stage')
    if any(n.endswith('/in.scf') for n in spec['inputs']):
        if function!='calculate' or parameters['mode']!='scf' or not environment.get('magus_lammps') or set(native)-{'pressure'} or environment['magus_source']['source_commit']!=utilities.PIN:raise ValueError('Select the pinned LAMMPS single-point calculation and its registered executable')
        return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name('magus_lammps_eam.py' if eam else 'magus_lammps.py').resolve()),*argv[1:]]
    if native.get('chgnet_device'):
        from .magus_fixed_models import local_driver
        driver,args=local_driver(('chgnet',native['chgnet_device'],parameters['mode']))
        return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name(driver).resolve()),*args,*argv[1:]]
    if native.get('kim_model'):
        return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name('magus_kim_search.py' if function=='search' else 'magus_kim.py').resolve()),native['kim_model'],*(['--observe-cell'] if native.get('kim_variable_cell') else []),*argv[1:]]
    if any(n.endswith(('/mattersim_setting.yaml','/msim_pot.pth')) for n in spec['inputs']):
        if not mattersim_gpu(spec) or environment['magus_source']['source_commit']!=utilities.PIN:raise ValueError('Use the pinned MatterSim calculation with the staged checkpoint and settings')
        from .magus_fixed_models import local_driver
        driver,_=local_driver(('mattersim-noselect','cuda',parameters['mode']))
        return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name(driver).resolve()),*argv[1:]]
    if function!='validate' and any(n.endswith('/xtb.yaml') for n in spec['inputs']):
        if function!='calculate' or environment['magus_source']['source_commit']!=utilities.PIN:raise ValueError('Select the pinned molecular xTB batch calculation')
        return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name('magus_xtb.py').resolve()),*argv[1:]]
    if function!='validate' and any(n.endswith('/tblite.yaml') for n in spec['inputs']):
        if function not in ('calculate','search') or spec.get('magus_restart') or any(native.get(k) for k in ('use_ml','train_nep','use_smfr','use_parallel')) or environment['magus_source']['source_commit']!=utilities.PIN:
            raise ValueError('Select a fresh native TBLite calculation or serial fixed-composition search')
        driver='magus_tblite_search.py' if function=='search' else 'magus_tblite.py'
        return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name(driver).resolve()),*argv[1:]]
    if any(n.endswith(('/pw.scf','/pw.relax')) for n in spec['inputs']):
        if function=='search' and native.get('train_nep'):
            if spec.get('magus_restart') or not native.get('use_ml') or not environment.get('magus_qe') or any(native.get(k) for k in ('use_smfr','use_parallel')):raise ValueError('Select a fresh GPU training search with registered pw.x and templates for the selected reference calculations')
            return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name('magus_qe_training.py').resolve()),*argv[1:]]
        if function=='search':
            if spec.get('magus_restart') or any(native.get(k) for k in ('use_ml','train_nep','use_smfr','use_parallel')) or not any(n.endswith('/pw.relax') for n in spec['inputs']) or not environment.get('magus_qe') or environment['magus_source']['source_commit']!=utilities.PIN:raise ValueError('Select a fresh serial search with registered pw.x and a fixed-cell pw.relax template')
            return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name('magus_qe_search.py').resolve()),*argv[1:]]
        mode=parameters.get('mode');driver='magus_qe_relax.py' if mode=='relax' else 'magus_qe.py'
        if function!='calculate' or mode not in ('scf','relax') or not any(n.endswith('/pw.'+mode) for n in spec['inputs']) or not environment.get('magus_qe') or environment['magus_source']['source_commit']!=utilities.PIN:raise ValueError('Select a registered pw.x and a pinned MAGUS calculate SCF environment')
        return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name(driver).resolve()),*argv[1:]]
    if native.get('binary_hull'):
        return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name('magus_binary_hull.py').resolve()),*argv[1:]]
    if native.get('use_parallel'):
        return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name('magus_pamagus.py').resolve()),*argv[1:]]
    if native.get('use_smfr'):
        return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name('magus_smfr.py').resolve()),*argv[1:]]
    if native.get('train_nep'):
        return [executables(environment)[1],'-I','-B',str(Path(__file__).with_name('magus_training.py').resolve()),*argv[1:]]
    return argv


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


def trains_nep(run):
    return run.get('engine')=='magus.search' and (run.get('parameters') or {}).get('train_nep') is True


def mattersim_gpu(run):
    names=set(run.get('inputs',{}))|{s['name'] for s in run.get('snapshots',[])}
    return run.get('engine')=='magus.calculate' and any(n.endswith('/mattersim_setting.yaml') and n.rsplit('/',1)[0]+'/msim_pot.pth' in names for n in names)


def inference_gpu(run):
    p=run.get('parameters') or {}
    return bool(p.get('native_plugin') and p.get('model_device')=='cuda') or mattersim_gpu(run) or (run.get('engine')=='magus.calculate' and (p.get('chgnet_device')=='cuda' or (p.get('external_backend') in ('dp','dp-noselect') or p.get('fit_plugin') in ('dp-otf','mace')) and p.get('model_device')=='cuda'))


def process_environment(environment, process_env, gpu=None, *, inference=False):
    value = process_env(environment, '' if gpu is None else gpu)
    value.pop('AIMATTERLAB_MAGUS_PROGRAMS',None)
    if programs:=(environment.get('magus_registered_runtime') or {}).get('programs'):
        value['AIMATTERLAB_MAGUS_PROGRAMS']=json.dumps(programs,sort_keys=True)
    for key in ('AIMATTERLAB_NEP_EXECUTABLE','AIMATTERLAB_NEP_SHA256'):value.pop(key,None)
    if gpu is not None and not inference:
        trainer=(environment.get('magus_registered_runtime') or {}).get('trainer')
        if not trainer:raise ValueError('Register and verify the NEP training executable before training')
        value.update(AIMATTERLAB_NEP_EXECUTABLE=trainer['path'],AIMATTERLAB_NEP_SHA256=trainer['sha256'])
    # Do not import other registered engines or ambient PYTHONPATH packages into MAGUS.
    value.pop('PYTHONPATH', None)
    value.pop('PYTHONHOME', None)
    value['PYTHONNOUSERSITE'] = '1'
    for key in ('VASP_COMMAND','VASP_SCRIPT','ASE_VASP_COMMAND','VASP_PP_PATH'):
        value.pop(key,None)
    for key in ('AIMATTERLAB_QE_EXECUTABLE','AIMATTERLAB_QE_SHA256'):value.pop(key,None)
    for key in ('AIMATTERLAB_LMP_EXECUTABLE','AIMATTERLAB_LMP_SHA256','AIMATTERLAB_LMP_LIBRARIES'):value.pop(key,None)
    for key in ('DFTB_COMMAND','ASE_DFTB_COMMAND','DFTB_PREFIX','AIMATTERLAB_DFTB_EXECUTABLE','AIMATTERLAB_DFTB_SHA256'):value.pop(key,None)
    dftb=(environment.get('magus_registered_runtime') or {}).get('dftb')
    if dftb:value.update(AIMATTERLAB_DFTB_EXECUTABLE=dftb['program'],AIMATTERLAB_DFTB_SHA256=dftb['program_sha256'])
    lmp=(environment.get('magus_registered_runtime') or {}).get('lammps')
    if lmp:value.update(AIMATTERLAB_LMP_EXECUTABLE=lmp['program'],AIMATTERLAB_LMP_SHA256=lmp['program_sha256'],AIMATTERLAB_LMP_LIBRARIES=lmp['libraries_sha256'])
    qe=(environment.get('magus_registered_runtime') or {}).get('qe')
    if qe:value.update(AIMATTERLAB_QE_EXECUTABLE=qe['path'],AIMATTERLAB_QE_SHA256=qe['sha256'])
    if environment.get('magus_vasp'):
        import shlex
        value.update(ASE_VASP_COMMAND=shlex.quote(environment['magus_vasp']['executable']),VASP_PP_PATH=environment['magus_vasp']['potentials'])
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
    function=engine.split('.',1)[1]
    if spec.get('parameters',{}).get('stage_chain'):
        from .magus_stage_plan import DRIVER
        checked=run_json(executables(environment)[1],Path(__file__).with_name(DRIVER),'inspect',{'function':function,'parameters':spec['parameters'],'directory':str(directory),'seeds':sorted(n for n in spec['inputs'] if n.startswith('Seeds/'))},process_environment,timeout=60)
        if checked['stage_chain'].get('quip_runtime')!=spec.get('magus_runtime',{}).get('stage_quip'):raise ValueError('The loaded QUIP implementation differs from the frozen project environment')
        return checked
    if spec.get('parameters',{}).get('native_plugin'):
        from . import magus_native_plan as native
        return run_json(executables(environment)[1],Path(__file__).with_name(native.DRIVER),'inspect',{'source':environment['repositories']['magus'],'directory':str(directory),'function':function,'parameters':spec['parameters'],'names':list(spec['inputs'])},process_environment,timeout=60)
    if spec.get('parameters',{}).get('fit_plugin'):
        from . import magus_fit_plan as fit
        return run_json(executables(environment)[1],Path(__file__).with_name(fit.DRIVER),'inspect',{'source':environment['repositories']['magus'],'directory':str(directory),'parameters':spec['parameters']},process_environment,timeout=60)
    if spec.get('parameters',{}).get('dataset_plugin'):
        from . import magus_dataset_plan as ds
        return run_json(executables(environment)[1],Path(__file__).with_name(ds.DRIVER),'inspect',{'source':environment['repositories']['magus'],'directory':str(directory),'parameters':spec['parameters']},process_environment,timeout=60)
    if action:=spec.get('parameters',{}).get('mtp_shared'):
        from .magus_mtp_shared import DRIVER
        return run_json(executables(environment)[1],Path(__file__).with_name(DRIVER),'inspect',{'directory':str(directory),'action':action},process_environment,timeout=60)
    if function=='calculate' and (backend:=spec.get('parameters',{}).get('external_backend')):
        from .magus_external import DRIVER
        return run_json(executables(environment)[1],Path(__file__).with_name(DRIVER),'inspect',{'directory':str(directory),'backend':backend,'mode':spec['parameters'].get('mode','relax'),'names':list(spec['inputs']),'device':spec['parameters'].get('model_device','cpu')},process_environment,timeout=30)
    if function=='validate':
        return run_json(executables(environment)[1],Path(__file__).with_name('magus_validate_options.py'),'inspect',
                        {'directory':str(directory)},process_environment,timeout=15)
    if function=='update':
        from . import magus_update as update
        report=run_json(executables(environment)[1],Path(update.__file__),'--check',{'source':environment['repositories']['magus']},process_environment,timeout=15)
        return {**report,'scientific_status':'not_run'}
    if function=='test':
        report=run_json(executables(environment)[1],Path(__file__).with_name('magus_selftest.py'),'preflight',{'source':environment['repositories']['magus']},process_environment,timeout=15)
        if report.get('status')!='passed':raise ValueError(report.get('message') or 'Native test reporter unavailable')
        return {**report,'scientific_status':'not_run'}
    if function=='summary' and phase_plan.selected(spec.get('parameters')):
        return run_json(executables(environment)[1], Path(__file__).with_name('magus_ternary_summary.py'),'preflight',{'directory':str(directory),'names':list(spec['inputs']),'parameters':spec['parameters']},process_environment,timeout=30)
    if function in utilities.COMMANDS:
        utilities.argv(function,spec.get('parameters',{}),spec['inputs'])
        return {'status':'passed','scope':'Reviewed CLI options and run-directory snapshot','scientific_status':'not_run'}
    python = executables(environment)[1]
    report = run_json(python, Path(__file__).with_name('magus_cpu_input.py'), 'inspect',
                      {'function': engine.split('.', 1)[1], 'parameters': spec.get('parameters', {}),
                       'directory': str(directory), **({'restart_generation':spec['magus_restart']['generation']} if spec.get('magus_restart') else {})}, process_environment, timeout=30)
    if report.get('status') != 'passed':
        raise ValueError(report.get('message') or 'MAGUS CPU input check failed')
    if report.get('molecular_blocks') and environment['magus_source']['source_commit']!=utilities.PIN:raise ValueError('Use the fixed MAGUS release for molecular crystal generation')
    if report.get('layer') and environment['magus_source']['source_commit']!=utilities.PIN:raise ValueError('Use the pinned MAGUS version for native atomic layer generation')
    return {**report, 'scientific_status': 'not_run'}


DIAGNOSTICS = {'magus.doctor', 'magus.validate', 'magus.explain-error'}


def runtime_identity(environment):
    executable, python = executables(environment)
    config = Path(python).parent.parent / 'pyvenv.cfg'
    if not config.is_file():
        raise ValueError('Register MAGUS in a dedicated Python virtual environment')
    names = {'cli': Path(executable), 'python': Path(python).resolve(), 'venv': config}
    rules={name:engine_contracts.rule(name) for name in ENGINES}
    def contracts_hash(value):return hashlib.sha256(json.dumps(value,sort_keys=True).encode()).hexdigest()
    current_hash=contracts_hash(rules)
    # The new maintenance route is opt-in. Keep the exact previous set of contracts valid
    # for existing registrations and in-flight science runs. Changes to any old rule still invalidate it.
    installed=environment.get('magus_registered_runtime')
    if installed and installed.get('contract_sha256')==contracts_hash({k:v for k,v in rules.items() if k!='magus.update'}):
        current_hash=installed['contract_sha256']
    result = {'files': {key: {'path': str(path), 'sha256': stable_file_snapshot(path, max_bytes=128 * 1024 * 1024)['sha256']}
                        for key, path in names.items()}, 'contract_sha256':current_hash}
    if environment.get('magus_programs'):
        from .magus_external import identities
        result['programs']=identities(environment['magus_programs'])
    if environment.get('magus_dftb'):
        from .magus_dftb import executable as dftb_executable
        result['dftb']=dftb_executable(environment['magus_dftb'])
    if environment.get('magus_lammps'):
        from .magus_lammps import runtime
        result['lammps']={**runtime(environment['magus_lammps']),'driver_sha256':stable_file_snapshot(Path(__file__).with_name('magus_lammps.py'))['sha256']}
    if environment.get('magus_qe'):
        exe=Path(environment['magus_qe']);result['qe']={'path':str(exe),'sha256':stable_file_snapshot(exe)['sha256'],'driver_sha256':stable_file_snapshot(Path(__file__).with_name('magus_qe.py'))['sha256'],'relax_driver_sha256':stable_file_snapshot(Path(__file__).with_name('magus_qe_relax.py'))['sha256']}
    if environment.get('magus_vasp'):
        exe=Path(environment['magus_vasp']['executable'])
        result['vasp']={'path':str(exe),'sha256':stable_file_snapshot(exe)['sha256'],'potentials':environment['magus_vasp']['potentials']}
    if environment.get('magus_trainer'):
        exe=Path(environment['magus_trainer']);helper=Path(__file__).with_name('magus_training.py')
        result['trainer']={'path':str(exe),'sha256':stable_file_snapshot(exe)['sha256'],'bridge_sha256':stable_file_snapshot(helper)['sha256']}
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


def quip_identity(environment):
    import subprocess
    helper=Path(__file__).with_name('magus_quip.py')
    check=subprocess.run([executables(environment)[1],'-I','-B',str(helper),'identity'],capture_output=True,text=True,timeout=25,stdin=subprocess.DEVNULL)
    if check.returncode:raise ValueError('Select a registered Linux QUIP environment: '+check.stderr[-500:])
    return json.loads(check.stdout)


def run_identity(environment,spec):
    identity=runtime_identity(environment)
    files=set(spec.get('inputs',{}))|{s['name'] for s in spec.get('snapshots',[])}
    if spec.get('parameters',{}).get('stage_chain'):
        from . import magus_stage_plan as stages
        identity['stage_helpers']={n:stable_file_snapshot(Path(__file__).with_name(n))['sha256'] for n in (stages.DRIVER,*stages.HELPERS,*(stages.SEARCH_HELPERS if spec['engine']=='magus.search' else ()),*(stages.POOL_HELPERS if spec['parameters'].get('stage_pool') else ()))}
        if any(s['calculator']=='quip' for s in stages.decode(spec['parameters']['stage_chain'])):identity['stage_quip']=quip_identity(environment)
        return identity
    if spec.get('engine')=='magus.mutate':
        identity['mutation_helpers']={n:stable_file_snapshot(Path(__file__).with_name(n))['sha256'] for n in ('magus_structure_ops.py','magus_search_operators.py')}
    if spec.get('parameters',{}).get('native_plugin'):
        from . import magus_native_plan as native
        identity['native_helpers']={n:stable_file_snapshot(Path(__file__).with_name(n))['sha256'] for n in (native.DRIVER,*native.HELPERS)};return identity
    if spec.get('engine')=='magus.calculate' and spec.get('parameters',{}).get('fit_plugin'):
        from . import magus_fit_plan as fit
        identity['fit_helpers']={n:stable_file_snapshot(Path(__file__).with_name(n))['sha256'] for n in (fit.DRIVER,*fit.helpers(spec['parameters']['fit_plugin']))};return identity
    if spec.get('engine')=='magus.calculate' and spec.get('parameters',{}).get('dataset_plugin'):
        from . import magus_dataset_plan as ds
        identity['dataset_helpers']={n:stable_file_snapshot(Path(__file__).with_name(n))['sha256'] for n in (ds.DRIVER,*ds.helpers(spec['parameters']['dataset_plugin']))}
        return identity
    if spec.get('engine')=='magus.calculate' and spec.get('parameters',{}).get('mtp_shared'):
        from . import magus_mtp_shared as shared
        identity['mtp_shared_helpers']={n:stable_file_snapshot(Path(__file__).with_name(n))['sha256'] for n in (shared.DRIVER,*shared.HELPERS)}
        return identity
    if spec.get('engine')=='magus.calculate' and spec.get('parameters',{}).get('external_backend'):
        from .magus_external import DRIVER,helpers
        identity['external_helpers']={n:stable_file_snapshot(Path(__file__).with_name(n))['sha256'] for n in (DRIVER,*helpers(spec['parameters']['external_backend']))}
    if spec.get('engine')=='magus.calculate' and any(n.endswith('/dftb.yaml') for n in files):identity['dftb_driver']=stable_file_snapshot(Path(__file__).with_name('magus_dftb.py'))['sha256']
    if spec.get('engine')=='magus.calculate' and spec.get('parameters',{}).get('pressure_report') is True:identity['pressure_driver']=stable_file_snapshot(Path(__file__).with_name('magus_pressure.py'))['sha256']
    if spec.get('engine')=='magus.summary' and phase_plan.selected(spec.get('parameters')):
        identity['phase_summary_helpers']={n:stable_file_snapshot(Path(__file__).with_name(n))['sha256'] for n in phase_plan.LOCAL_HELPERS}
    if spec.get('engine')=='magus.calculate' and any(n.endswith('/ani.yaml') for n in files):
        import subprocess
        helper=Path(__file__).with_name('magus_ani.py');check=subprocess.run([executables(environment)[1],'-I','-B',str(helper),'identity'],capture_output=True,text=True,timeout=25,stdin=subprocess.DEVNULL)
        if check.returncode:raise ValueError('Select a registered environment with the complete offline ANI-1ccx model: '+check.stderr[-500:])
        identity['ani']={**json.loads(check.stdout),'driver_sha256':stable_file_snapshot(helper)['sha256']}
    if spec.get('engine')=='magus.calculate' and any(n.endswith('/quip.yaml') for n in files):
        helper=Path(__file__).with_name('magus_quip.py')
        identity['quip']={**quip_identity(environment),'driver_sha256':stable_file_snapshot(helper)['sha256']}
        if any(n.endswith('/gap.xml') for n in files):identity['gap_driver']=stable_file_snapshot(helper.with_name('magus_gap.py'))['sha256']
    if spec.get('engine')=='magus.calculate' and any(n.endswith('/potential.eam.alloy') for n in files):identity['lammps_eam_driver']=stable_file_snapshot(Path(__file__).with_name('magus_lammps_eam.py'))['sha256']
    if spec.get('engine')=='magus.calculate' and spec.get('parameters',{}).get('chgnet_device'):
        import subprocess
        helper=Path(__file__).with_name('magus_chgnet.py');seen=subprocess.run([executables(environment)[1],'-I','-B',str(helper),'identity'],capture_output=True,text=True,timeout=20,stdin=subprocess.DEVNULL)
        if seen.returncode:raise ValueError('Select a CHGNet environment with its bundled MPtrj checkpoint: '+seen.stderr[-500:])
        identity['chgnet']={**json.loads(seen.stdout),'driver_sha256':stable_file_snapshot(helper)['sha256']}
        if spec.get('parameters',{}).get('mode')=='relax':identity['chgnet_relax_driver']=stable_file_snapshot(helper.with_name('magus_chgnet_relax.py'))['sha256']
    if model:=spec.get('parameters',{}).get('kim_model'):
        import subprocess
        helper=Path(__file__).with_name('magus_kim.py');seen=subprocess.run([executables(environment)[1],'-I','-B',str(helper),model,'identity'],capture_output=True,text=True,timeout=25,stdin=subprocess.DEVNULL)
        if seen.returncode:raise ValueError('Select a Portable Model installed in the registered KIM environment: '+seen.stderr[-500:])
        identity['kim']={**json.loads(seen.stdout),'driver_sha256':stable_file_snapshot(helper)['sha256']}
        if spec.get('engine')=='magus.search':identity['kim_search_driver']=stable_file_snapshot(helper.with_name('magus_kim_search.py'))['sha256']
        if spec.get('engine')=='magus.search' or spec.get('parameters',{}).get('kim_variable_cell'):identity['kim_cell_driver']=stable_file_snapshot(helper.with_name('magus_kim_cell.py'))['sha256']
    if mattersim_gpu(spec):
        import subprocess
        helper=Path(__file__).with_name('magus_mattersim.py');seen=subprocess.run([executables(environment)[1],'-I','-B',str(helper),'identity'],capture_output=True,text=True,timeout=20,stdin=subprocess.DEVNULL)
        if seen.returncode:raise ValueError('Select a MAGUS environment containing the MatterSim package: '+seen.stderr[-500:])
        identity['mattersim']={**json.loads(seen.stdout),'driver_sha256':stable_file_snapshot(helper)['sha256']}
        if spec.get('parameters',{}).get('mode','relax')=='relax':identity['mattersim_relax_driver']=stable_file_snapshot(helper.with_name('magus_mattersim_relax.py'))['sha256']
    if 'chgnet_relax_driver' in identity or 'mattersim_relax_driver' in identity:identity['model_relax_helper']=stable_file_snapshot(Path(__file__).with_name('magus_model_relax.py'))['sha256']
    if spec.get('engine')=='magus.calculate' and any(n.endswith('/xtb.yaml') for n in files):
        import subprocess
        helper=Path(__file__).with_name('magus_xtb.py');seen=subprocess.run([executables(environment)[1],'-I','-B',str(helper),'identity'],capture_output=True,text=True,timeout=20,stdin=subprocess.DEVNULL)
        if seen.returncode:raise ValueError('The selected interpreter cannot load xtb-python and libxtb: '+seen.stderr[-600:])
        identity['xtb']={**json.loads(seen.stdout),'driver_sha256':stable_file_snapshot(helper)['sha256']}
    if spec.get('engine') in ('magus.calculate','magus.search') and any(n.endswith('/tblite.yaml') for n in files):
        if spec['engine']=='magus.search':identity['tblite_search_driver']=stable_file_snapshot(Path(__file__).with_name('magus_tblite_search.py'))['sha256']
        import subprocess
        helper=Path(__file__).with_name('magus_tblite.py');python=executables(environment)[1]
        seen=subprocess.run([python,'-I','-B',str(helper),'identity'],stdin=subprocess.DEVNULL,capture_output=True,text=True,timeout=20)
        if seen.returncode:raise ValueError('The registered MAGUS interpreter cannot load its native TBLite plugin and library: '+seen.stderr[-600:])
        identity['tblite']={**json.loads(seen.stdout),'driver_sha256':stable_file_snapshot(helper)['sha256']}
    ionic=any(n.endswith('/pw.relax') for n in files)
    if spec.get('engine')=='magus.search' and spec.get('parameters',{}).get('train_nep') and (ionic or any(n.endswith('/pw.scf') for n in files)):
        identity['qe_training_driver']=stable_file_snapshot(Path(__file__).with_name('magus_qe_training.py'))['sha256']
        if ionic:identity['qe_training_relax_driver']=stable_file_snapshot(Path(__file__).with_name('magus_qe_training_relax.py'))['sha256']
    elif spec.get('engine')=='magus.search' and ionic:
        identity['qe_search_driver']=stable_file_snapshot(Path(__file__).with_name('magus_qe_search.py'))['sha256']
    if spec.get('engine')=='magus.search' and spec.get('parameters',{}).get('binary_hull'):
        identity['binary_hull_driver']=stable_file_snapshot(Path(__file__).with_name('magus_binary_hull.py'))['sha256']
    if spec.get('engine')=='magus.search' and spec.get('parameters',{}).get('use_smfr'):
        identity['smfr_bridge']=stable_file_snapshot(Path(__file__).with_name('magus_smfr.py'))['sha256']
    if spec.get('engine')=='magus.search' and spec.get('parameters',{}).get('use_parallel'):
        identity['pamagus_bridge']=stable_file_snapshot(Path(__file__).with_name('magus_pamagus.py'))['sha256']
    return identity


def verify_runtime(run):
    environment = run['environment_snapshot']
    source_manifest(environment)
    if run_identity(environment,run) != run.get('magus_runtime'):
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
        suffix='; see update-native.log. The original environment was not replaced.' if engine=='magus.update' else ''
        raise ValueError(f'MAGUS exited with code {exit_code}'+suffix)
    if engine=='magus.update':
        from .magus_update import observe
        verify_runtime(run)
        return observe(directory,run.get('parameters',{}))
    function=engine.split('.',1)[1]
    if function=='summary' and phase_plan.selected(run.get('parameters')):
        verify_runtime(run);snap={s['name']:s['sha256'] for s in run['snapshots']};report=run_json(executables(run['environment_snapshot'])[1],Path(__file__).with_name('magus_ternary_summary.py'),'observe',{'directory':str(directory),'names':list(snap),'parameters':run['parameters']},process_environment,timeout=45)
        dim=len(run['parameters']['boundary']);q=report[phase_plan.report_field(dim)]
        if q['elements']!=run['parameters']['boundary'] or {k:v['sha256'] for k,v in q['inputs'].items()}!=snap:raise ValueError('Phase diagram differs from its reviewed elements or frozen trajectories')
        return report
    if function in utilities.COMMANDS:
        return utilities.observe(function,directory,run.get('parameters',{}))
    python = executables(run['environment_snapshot'])[1]
    if run.get('parameters',{}).get('native_plugin'):
        from . import magus_native_plan as native
        verify_runtime(run);checked=(run.get('execution_check',{}).get('report') or run['validation'])['native_operation']
        if checked['inputs']!={s['name']:s['sha256'] for s in run['snapshots']}:raise ValueError('Native project inputs differ from the reviewed snapshots')
        return run_json(python,Path(__file__).with_name(native.DRIVER),'observe',{'directory':str(directory),'checked':checked},process_environment,timeout=60)
    if run.get('parameters',{}).get('fit_plugin'):
        from . import magus_fit_plan as fit
        verify_runtime(run);op=fit.operation(run['parameters']);checked=(run.get('execution_check',{}).get('report') or run['validation']).get('potential_fit')
        if not checked or (checked['plugin'],checked['device'])!=op or checked['inputs']!={s['name']:s['sha256'] for s in run['snapshots']}:raise ValueError('Fitted potential differs from the reviewed inputs and allocation')
        def fit_asset(n,raw=False):
            p=directory/n
            if p.resolve(strict=True)!=p:raise ValueError('Linked trainer output: '+n)
            return stable_file_snapshot(p,include_bytes=raw,max_bytes=128<<10 if raw else 128<<20)
        meta,data=fit_asset(fit.REPORT,True);q=json.loads(data);assets={n:{k:v for k,v in fit_asset(n).items() if k in ('size','sha256')} for n in fit.outputs(op[0])}
        fit.verify(q,checked,assets);return {'status':'passed','scope':'Native fit and model reload from supplied labels; no independent accuracy evaluation','path':fit.REPORT,'artifacts':{**assets,fit.REPORT:{k:meta[k] for k in ('size','sha256')}}}
    if run.get('parameters',{}).get('dataset_plugin'):
        from . import magus_dataset_plan as ds
        verify_runtime(run);op=ds.operation(run['parameters']);checked=(run.get('execution_check',{}).get('report') or run['validation']).get('dataset_update')
        if not checked or (checked['plugin'],checked['previous'])!=op or checked['inputs']!={s['name']:s['sha256'] for s in run['snapshots']}:raise ValueError('Dataset split inputs differ from the reviewed project')
        def snapshot(name,limit,read=False):
            p=directory/name
            if p.resolve()!=p:raise ValueError('Linked dataset export: '+name)
            return stable_file_snapshot(p,include_bytes=read,max_bytes=limit)
        meta,raw=snapshot(ds.REPORT,128<<10,True);q=json.loads(raw);lineage,raw=snapshot(ds.LINEAGE,2<<20,True)
        assets={n:{k:v for k,v in item.items() if k in ('sha256','size')} for n,item in [(ds.LINEAGE,lineage),*((n,snapshot(n,(128 if op[0]==ds.DP else 32)<<20)) for n in ds.files(op[0]))]}
        ds.verify_report(q,checked,assets,json.loads(raw));return {'status':'passed','scope':'Native labeled dataset update; no model training or inference','scientific_status':'not_run','dataset_update':q,'path':ds.REPORT,'artifacts':{**assets,ds.REPORT:{k:meta[k] for k in ('sha256','size')}}}
    if run.get('parameters',{}).get('stage_chain'):
        from . import magus_stage_plan as stages
        verify_runtime(run)
        reviewed=(run.get('execution_check',{}).get('report') or run['validation']).get('stage_chain')
        if not reviewed or reviewed['plan']!=stages.binding(function,run['parameters']) or reviewed['inputs']!={s['name']:s['sha256'] for s in run['snapshots']}:raise ValueError('Stage selection or inputs differ from the reviewed draft')
        return run_json(python,Path(__file__).with_name(stages.DRIVER),'observe',{'directory':str(directory),'checked':reviewed},process_environment,timeout=45)
    from . import magus_mtp_shared as mtp
    action=run.get('parameters',{}).get('mtp_shared');selecting=action in mtp.SELECTION;updating=action in mtp.UPDATES
    evaluating=action in mtp.EVALUATIONS;training_only=action in mtp.TRAINING_ONLY
    if selecting or updating or evaluating or training_only:
        scope='Native two-level MLIP fit on the supplied training CFG; no prediction or validation data' if training_only else 'Native MLIP calc-errors against supplied periodic reference labels' if evaluating else 'Native MLIP selection; returned source geometries, no new reference labels' if selecting else 'Native shared CFG append; stored labels supplied by the project'
        observation={'status':'passed','path':mtp.artifacts(action)[1],'scope':scope,'artifacts':{},'scientific_status':'not_run'}
    else:
        observation=run_json(python, Path(__file__).with_name('magus_cpu_output.py'), 'inspect',
                             {'engine':engine,'parameters':run.get('parameters',{}),'directory':str(directory)},process_environment,timeout=30)
        if observation.get('status')!='passed':raise ValueError('MAGUS output inspection did not pass')
    if action:=run.get('parameters',{}).get('mtp_shared'):
        from . import magus_mtp_shared as shared
        verify_runtime(run);checked=(run.get('execution_check',{}).get('report') or run['validation']).get('mtp_shared')
        meta,raw=stable_file_snapshot(directory/shared.REPORT,include_bytes=True,max_bytes=2*1024*1024);r=json.loads(raw)
        names=shared.artifacts(action)[1:];observed={n:{k:v for k,v in stable_file_snapshot(directory/n,max_bytes=128<<20).items() if k in ('sha256','size')} for n in names}
        if not checked or checked['inputs']!={s['name']:s['sha256'] for s in run['snapshots']} or any(r.get(k)!=v for k,v in checked.items()) or checked['plan']['action']!=action or r.get('program')!=run['magus_runtime']['programs']['mlp'] or r.get('outputs')!=observed or action in shared.PREDICTIONS and r.get('frames')!=observation['frames']:raise ValueError('Shared MTP inputs, outputs or program differ from the reviewed calculation')
        shared.check_trace(action,checked,r);observation['artifacts'].update({n:v for n,v in observed.items() if n!='out.traj'});observation['artifacts'][shared.REPORT]={k:meta[k] for k in ('sha256','size')}
        observation['mtp_shared']={'action':action,'dataset_frames':checked['dataset_frames'],'calls':r['calls'],'report':shared.REPORT}
        if training_only:
            observation['mtp_shared']['fit_report']=r['fit_report'];observation['path']=shared.REPORT
            return observation  # Training samples are not output trajectory frames.
        if evaluating:
            for row in r['evaluation']['levels']:
                name=shared.evaluation.logfile(row['stage']);meta,raw=stable_file_snapshot(directory/name,include_bytes=True,max_bytes=2<<20)
                if meta['sha256']!=observed[name]['sha256'] or shared.evaluation.parse_output(raw.decode('utf-8'))[1]!=row['metrics']:raise ValueError('Reference metrics differ from the MLIP output')
            observation['mtp_shared']['evaluation']=r['evaluation'];observation['frames']=r['evaluation']['frames']
            return observation
        if selecting:
            observation['mtp_shared']['selection']=r['selection'];observation['frames']=r['selection']['selected_count']
            return observation
        if updating:
            observation['mtp_shared']['dataset_update']=r['dataset_update'];observation['frames']=r['dataset_update']['total_frames']
            return observation
        if len(shared.PREDICTIONS[action])==2:observation['mtp_shared']['comparison']=r['comparison']
    if backend:=run.get('parameters',{}).get('external_backend'):
        from .magus_external import REPORT,program_key
        meta,raw=stable_file_snapshot(directory/REPORT,include_bytes=True,max_bytes=2*1024*1024);report=json.loads(raw)
        plan=(run.get('execution_check',{}).get('report') or run['validation']).get('external_calculator',{});traj=observation['artifacts']['out.traj']
        if (not plan or any(report.get(k)!=v for k,v in plan.items()) or report.get('program')!=run['magus_runtime']['programs'][program_key(backend)] or
                report.get('inputs')!={s['name']:s['sha256'] for s in run['snapshots']} or report.get('output')!={k:traj[k] for k in ('size','sha256')} or
                len(report.get('frames',[]))!=observation['frames']):raise ValueError('External program, input files or native output differ from the reviewed job')
        from . import magus_external_cards as cards
        if backend in cards.NAMES:
            archive=stable_file_snapshot(directory/cards.ARCHIVE,max_bytes=128<<20);binding={k:archive[k] for k in ('size','sha256')}
            if report.get('native_archive')!=binding:raise ValueError('Native input/output archive differs from the completed calculation')
            observation['artifacts'][cards.ARCHIVE]=binding
        summary=[{k:f[k] for k in ('frame','formula','energy_eV','max_force_eV_A')} for f in report['frames']]
        if backend in cards.DEEPMD:
            from .magus_deepmd import check_frame
            for i,(f,s) in enumerate(zip(report['frames'],summary)):
                check_frame(plan,report['program']['deepmd'],f['deepmd'],i);s['deepmd']=f['deepmd']
        if backend=='confine':
            from .magus_confine import check_frame_identity
            for f,s in zip(report['frames'],summary):
                check_frame_identity(plan,report['program']['confine'],f['confine']);s['confine']=f['confine']
        if backend=='castep':
            for f,s in zip(report['frames'],summary):
                detail=f['castep'];used=detail['pseudopotentials']
                if detail['keyword_version']!=plan['keyword_version'] or not used or any(h!=report['inputs'][plan['pseudopotentials'][el]] for el,h in used.items()):raise ValueError('CASTEP report does not bind the selected species inputs')
                s['castep']=detail
        observation['external_calculator']={**plan,'program':report['program'],'report':REPORT,'frames':summary}
        if backend=='mtp-noselect':
            model_sha=report['inputs'][plan['model']]
            if report['mlip_batch']['input_model_sha256']!=model_sha:raise ValueError('Fixed MTP evidence differs from the selected input model')
            observation['external_calculator']['model_sha256']=model_sha
        observation['artifacts'][REPORT]={k:meta[k] for k in ('sha256','size')}
    if run.get('parameters',{}).get('pressure_report'):
        q=observation.get('pressure_report',{});snap={s['name']:s['sha256'] for s in run['snapshots']};plan=run['validation'].get('pressure_plan',{});files=q.get('files',{})
        if not plan or any(q.get(k)!=v for k,v in plan.items()) or any(files.get(n)!=v for n,v in snap.items()) or files.get('out.traj')!=observation['artifacts']['out.traj']['sha256']:raise ValueError('Observed pressure, sources or trajectory differ from the reviewed single-point job')
    if run.get('validation',{}).get('layer') or observation.get('layer_geometry'):
        q=observation.get('layer_geometry',{});snap={s['name']:s['sha256'] for s in run['snapshots']};files=q.get('files',{})
        if not q or any(files.get(n,{}).get('sha256')!=snap[n] for n in ('config.yaml','formula-pool.txt') if n in snap) or any(q.get(k)!=v for k,v in (run['validation'].get('layer') or {}).items()):raise ValueError('Layer geometry differs from the snapshotted generation inputs')
    if run.get('parameters',{}).get('binary_hull'):
        report=observation.get('binary_hull',{});snap={s['name']:s['sha256'] for s in run['snapshots']}
        if not report or report.get('config_sha256')!=snap['config.yaml'] or report.get('template_sha256')!=snap.get(report.get('template')) or report.get('pool_sha256')!=snap.get('formula-pool.txt'):raise ValueError('Binary search differs from its frozen inputs')
    if mattersim_gpu(run):
        expected=run['magus_runtime']['mattersim'];q=observation.get('mattersim',{});snap={s['name']:s['sha256'] for s in run['snapshots']}
        if (q.get('mode')!=run.get('parameters',{}).get('mode','relax') or q.get('runtime')!={k:v for k,v in expected.items() if k!='driver_sha256'} or q.get('gpu_id')!=run['gpu'] or not q.get('sha256') or q['sha256']!=snap.get(q.get('model')) or q.get('input_sha256')!=snap['structures.traj'] or q.get('config_sha256')!=snap['config.yaml'] or q.get('template_sha256')!=snap.get('inputFold/'+str(q.get('stage'))+'/mattersim_setting.yaml')):raise ValueError('MatterSim runtime, allocation, checkpoint or inputs differ from the reviewed calculation')
    if engine=='magus.generate' and any(s['name'].startswith('blocks/') for s in run['snapshots']):
        q=observation.get('molecular_geometry',{});files=q.get('files',{});snap={s['name']:s['sha256'] for s in run['snapshots']}
        if q.get('mode')!='bulk-molecular-generate' or any(files.get(n,{}).get('sha256')!=h for n,h in snap.items()) or files.get('gen.traj',{}).get('sha256')!=observation['artifacts']['gen.traj']['sha256']:raise ValueError('Molecular generation inputs or output differ from the reviewed run')
    if engine=='magus.calculate' and any(s['name'].endswith('/in.scf') for s in run['snapshots']):
        expected=run['magus_runtime']['lammps'];q=observation.get('lammps',{});snap={s['name']:s['sha256'] for s in run['snapshots']}
        if 'lammps_eam_driver' in run['magus_runtime']:
            key='inputFold/'+str(q.get('stage'))+'/potential.eam.alloy';v=(run['validation'].get('external_calculators') or [{}])[0]
            if key not in snap or q.get('pair_style')!='eam/alloy' or q.get('potential',{}).get('sha256')!=snap[key] or q.get('type_elements')!=v.get('type_elements'):raise ValueError('EAM/alloy potential or atom type mapping differs from reviewed project inputs')
        if any(q.get(k)!=expected[k] for k in ('program','program_sha256','libraries_sha256')) or q.get('config_sha256')!=snap['config.yaml'] or q.get('input_sha256')!=snap['structures.traj'] or q.get('template_sha256')!=snap.get('inputFold/'+str(q.get('stage'))+'/in.scf') or q.get('output_sha256')!=observation['artifacts']['out.traj']['sha256']:raise ValueError('LAMMPS runtime or inputs differ from the reviewed batch')
    if 'dftb_driver' in run.get('magus_runtime',{}):
        q=observation.get('dftb',{});expected=run['magus_runtime']['dftb'];snap={s['name']:s['sha256'] for s in run['snapshots']};plan=next((v for v in run['validation'].get('external_calculators',[]) if v.get('calculator')=='dftb'),None)
        if not plan or any(q.get(k)!=v for k,v in {**plan,**expected}.items()) or q.get('inputs')!=snap or q.get('output_sha256')!=observation['artifacts']['out.traj']['sha256']:raise ValueError('DFTB+ program, reviewed parameters or trajectories differ from the executed job')
    if 'ani' in run.get('magus_runtime',{}):
        expected=run['magus_runtime']['ani'];q=observation.get('ani',{});snap={s['name']:s['sha256'] for s in run['snapshots']};template='inputFold/'+str(q.get('stage'))+'/ani.yaml'
        if q.get('runtime')!={k:v for k,v in expected.items() if k!='driver_sha256'} or template not in snap or q.get('template_sha256')!=snap[template] or q.get('config_sha256')!=snap['config.yaml'] or q.get('input_sha256')!=snap['structures.traj'] or q.get('output_sha256')!=observation['artifacts']['out.traj']['sha256']:raise ValueError('ANI model, settings or trajectory differs from reviewed project inputs')
    if 'quip' in run.get('magus_runtime',{}):
        expected=run['magus_runtime']['quip'];q=observation.get('quip',{});snap={s['name']:s['sha256'] for s in run['snapshots']};folder='inputFold/'+str(q.get('stage'))+'/'
        if q.get('runtime')!={k:v for k,v in expected.items() if k!='driver_sha256'} or q.get('model')!=folder+('gap.xml' if 'gap_driver' in run['magus_runtime'] else 'potential.xml') or q.get('model_sha256')!=snap.get(q.get('model')) or q.get('template_sha256')!=snap.get(folder+'quip.yaml') or q.get('config_sha256')!=snap['config.yaml'] or q.get('input_sha256')!=snap['structures.traj'] or q.get('output_sha256')!=observation['artifacts']['out.traj']['sha256']:raise ValueError('QUIP runtime, potential file or trajectory differs from reviewed inputs')
    if 'chgnet' in run.get('magus_runtime',{}):
        expected=run['magus_runtime']['chgnet'];q=observation.get('chgnet',{});snap={s['name']:s['sha256'] for s in run['snapshots']};cuda=run['parameters']['chgnet_device']=='cuda'
        if (q.get('mode')!=run['parameters']['mode'] or q.get('runtime')!={k:v for k,v in expected.items() if k!='driver_sha256'} or q.get('device')!=('cuda:0' if cuda else 'cpu') or q.get('gpu_id')!=(run['gpu'] if cuda else None) or q.get('config_sha256')!=snap['config.yaml'] or q.get('input_sha256')!=snap['structures.traj'] or q.get('output_sha256')!=observation['artifacts']['out.traj']['sha256']):raise ValueError('CHGNet checkpoint, device or trajectory differs from the reviewed batch')
    if 'kim' in run.get('magus_runtime',{}):
        search=engine=='magus.search';expected=run['magus_runtime']['kim'];q=observation.get('kim_search' if search else 'kim',{});snap={s['name']:s['sha256'] for s in run['snapshots']}
        if q.get('mode')!=('kim-search' if search else run['parameters'].get('mode','relax')) or bool(q.get('variable_cell'))!=bool(run['parameters'].get('kim_variable_cell')) or q.get('runtime')!={k:v for k,v in expected.items() if k!='driver_sha256'} or q.get('config_sha256')!=snap['config.yaml'] or (q.get('final_sha256')!=observation['artifacts'][observation['path']]['sha256'] if search else q.get('input_sha256')!=snap['structures.traj']):raise ValueError('KIM runtime, model, driver or inputs differ from the reviewed job')
    if 'xtb' in run.get('magus_runtime',{}):
        expected=run['magus_runtime']['xtb'];report=observation.get('xtb',{});snap={s['name']:s['sha256'] for s in run['snapshots']}
        if report.get('runtime')!={k:v for k,v in expected.items() if k!='driver_sha256'} or (report.get('input_sha256'),report.get('config_sha256'),report.get('template_sha256'))!=(snap['structures.traj'],snap['config.yaml'],snap.get('inputFold/'+str(report.get('stage'))+'/xtb.yaml')):raise ValueError('xTB library, geometry, input or template differs from the reviewed calculation')
    if 'tblite' in run.get('magus_runtime',{}):
        search=engine=='magus.search';expected=run['magus_runtime']['tblite'];report=observation.get('tblite_search' if search else 'tblite',{});snap={s['name']:s['sha256'] for s in run['snapshots']}
        if (report.get('runtime')!={k:v for k,v in expected.items() if k!='driver_sha256'} or (report.get('config_sha256')!=snap['config.yaml'] if search else report.get('input_sha256')!=snap.get('structures.traj')) or report.get('template_sha256')!=snap.get('inputFold/'+str(report.get('stage'))+'/tblite.yaml')):raise ValueError('TBLite runtime, template or input trajectory differs from the reviewed calculation')
    if run.get('magus_restart'):
        from .magus_restart import completed
        observation['restart']=completed(run,directory,observation)
    return observation
