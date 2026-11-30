"""Inspect snapshotted MAGUS inputs in the registered interpreter; do not run MAGUS."""
import json
import math
import re
import sys
from pathlib import Path

import yaml


class InputLoader(yaml.SafeLoader):
    def compose_node(self, parent, index):
        if self.check_event(yaml.AliasEvent):
            raise ValueError('YAML aliases are not supported by the local MAGUS adapter')
        return super().compose_node(parent, index)

    def construct_mapping(self, node, deep=False):
        result = {}
        for key, value in node.value:
            key = self.construct_object(key, deep=deep)
            if not isinstance(key, str) or key in result:
                raise ValueError('MAGUS YAML requires unique string keys')
            result[key] = self.construct_object(value, deep=deep)
        return result


def mapping(path, fields):
    with path.open('rb') as handle:
        data = handle.read(128 * 1024 + 1)
    if len(data) > 128 * 1024:
        raise ValueError('MAGUS YAML exceeds 128 KiB')
    value = yaml.load(data, Loader=InputLoader)
    if not isinstance(value, dict) or fields is not None and set(value) - fields:
        raise ValueError('Unsupported local CPU MAGUS fields in ' + path.name)
    return value


GENERATION = {'symbols', 'formula', 'min_n_atoms', 'max_n_atoms', 'formulaType', 'structureType',
              'spacegroup', 'volRatio', 'minVolume', 'maxVolume', 'dRatio', 'bondRatio', 'symprec'}
POPULATION = {'initSize', 'popSize', 'numGen', 'saveGood', 'goodSize', 'randRatio'}
CALCULATOR = {'calculator', 'jobPrefix', 'mode', 'relaxLattice', 'maxStep', 'eps', 'maxMove', 'pressure', 'xc', 'ppLabel'}


def check(function, parameters, directory, *, search_queue=None, local_layers=False):
    if function in ('mutate','tool'):
        if __package__:from .magus_structure_ops import inspect_input
        else:from magus_structure_ops import inspect_input
        return inspect_input(function,parameters,directory)
    target = parameters.get('target', 'search') if function == 'validate' else function
    if target not in ('generate', 'calculate', 'search'):
        return {'status': 'passed', 'scope': 'No calculator configuration for this diagnostic'}
    fields = GENERATION | (POPULATION if target == 'search' else set())
    if target in ('generate', 'search'):
        fields |= {'HGDectector', 'OffspringCreator', 'distanceMatrix'}
    if target != 'generate':
        fields |= {'MainCalculator'}
    use_ml = function=='search' and parameters.get('use_ml') is True
    if use_ml:fields |= {'MLCalculator','DFTScf','DFTRelax','SelectDFTScf'}
    training = use_ml and parameters.get('train_nep') is True
    if training:fields |= {'poolSize','initNum','minNum'}
    if search_queue is not None and function == 'search':
        fields |= {'generator'}
    pa=function=='search' and parameters.get('use_parallel') is True
    if pa:
        if __package__:from . import magus_pamagus as parallel
        else:import magus_pamagus as parallel
        fields |= parallel.FIELDS
    smfr=function=='search' and parameters.get('use_smfr') is True
    if smfr:
        if __package__:from . import magus_smfr as sm
        else:import magus_smfr as sm
        fields |= sm.FIELDS
    binary=function=='search' and parameters.get('binary_hull') is True
    if binary:
        if __package__:from . import magus_binary_hull as hull
        else:import magus_binary_hull as hull
        fields |= hull.FIELDS
    config = mapping(directory / 'config.yaml', None)
    layer = local_layers and function=='generate' and config.get('structureType')=='layer'
    molecular=local_layers and function=='generate' and config.get('molMode') is True
    if molecular:
        if __package__:from . import magus_molecular_generate as blocks
        else:import magus_molecular_generate as blocks
        fields |= blocks.FIELDS
    elif (directory/'blocks').exists():raise ValueError('Bound molecular blocks require molMode: true in a standalone project generation')
    if layer:
        if __package__:from . import magus_layer_generate as layers
        else:import magus_layer_generate as layers
        fields |= layers.FIELDS
    pressure_plan=None
    if function=='calculate' and parameters.get('pressure_report') is True:
        if __package__:from . import magus_pressure
        else:import magus_pressure
        fields |= {'pressure'};pressure_plan=magus_pressure.inputs(directory,config,parameters)
    if function!='validate' and set(config)-fields:raise ValueError('Unsupported local CPU MAGUS fields in config.yaml')
    if binary:hull.inputs(config)
    if smfr:sm.inputs(config,directory)
    if pa:parallel.inputs(config,parameters)
    if search_queue is not None and config.get('generator') != search_queue:
        raise ValueError('The frozen generator configuration differs from the reviewed child allocations')
    if function == 'validate':
        # Native validate is read-only; return its findings, not a substitute verdict.
        return {'status': 'passed', 'scope': 'Snapshotted safe YAML for native MAGUS preflight'}
    if 'OffspringCreator' in config or 'HGDectector' in config or (directory / 'seed.vasp').exists():
        from magus.host_guest_config import HG_OPERATORS, host_guest_operator_settings
        operators = config.get('OffspringCreator', {})
        if not isinstance(operators, dict) or set(operators) - set(HG_OPERATORS):
            raise ValueError('Use declared host–guest operators for this CPU route')
        enabled, settings = host_guest_operator_settings(config)
        if (directory / 'seed.vasp').exists():
            from ase.io import read
            ratios = settings.get('guestperiod', {}).get('ratios', [])
            if not enabled or not 1 <= len(ratios) <= 1000 or parameters.get('number', len(ratios)) != len(ratios):
                raise ValueError('Seeded generation requires recognition and one frame per configured repeat pair')
            seed = read(directory / 'seed.vasp', format='vasp')
            if seed.constraints or len(set(seed.numbers)) != 1 or not 1 <= len(seed) <= 256 or not seed.pbc.all() or seed.cell.rank != 3:
                raise ValueError('Supply one unconstrained single-element bulk POSCAR seed')
    if not layer and config.get('structureType', 'bulk') != 'bulk':
        raise ValueError('Local CPU MAGUS currently supports bulk structures only')
    for key in ('minVolume','maxVolume'):
        if key in config and (type(config[key]) not in (int,float) or not math.isfinite(config[key])):raise ValueError('Expected a finite native cell volume in Å³: '+key)
    if config.get('maxVolume',-1)>0 and config.get('minVolume',-1)>config['maxVolume']:raise ValueError('Minimum cell volume exceeds maximum')
    for key, bound in {'min_n_atoms': 256, 'max_n_atoms': 256, 'initSize': 128, 'popSize': 128, 'numGen': 100, 'saveGood': 128, 'goodSize': 128}.items():
        if key in config and (type(config[key]) is not int or not 1 <= config[key] <= bound):
            raise ValueError('MAGUS CPU input exceeds supported range: ' + key)
    if molecular:
        gen,refs=blocks.inputs(directory,config);return {'status':'passed','scope':'Project molecule files and native molecular formula units','molecular_blocks':[{'name':name,'formula':a.get_chemical_formula()} for name,a in zip(config['inputMols'],refs)]}
    if layer:
        opts,_=layers.inputs(directory,config);return {'status':'passed','scope':'Atomic layer generation configuration','layer':opts}
    if target == 'generate':
        return {'status': 'passed', 'scope': 'Supported local bulk generation configuration only'}
    calculator = config.get('MainCalculator')
    chg=function=='calculate' and bool(parameters.get('chgnet_device'))
    if chg:
        if __package__:from . import magus_chgnet as chg_driver
        else:import magus_chgnet as chg_driver
        chg_driver.inputs(directory,config,parameters);chg_runtime=chg_driver.runtime()
    kim=function in ('calculate','search') and bool(parameters.get('kim_model'))
    if kim:
        if __package__:from . import magus_kim as kim_driver
        else:import magus_kim as kim_driver
        if not isinstance(calculator,dict) or set(calculator)-{'model','calculator','jobPrefix','mode','maxStep','relaxLattice','maxMove','eps','pressure'}:raise ValueError('Use one serial KIM Portable Model stage')
        if function=='search':
            if set(parameters)-{'kim_model','kim_variable_cell'} or search_queue is not None:raise ValueError('KIM search requires its own project model binding')
            if __package__:from . import magus_kim_search as ks
            else:import magus_kim_search as ks
            name,elements=ks.inputs(config,parameters)
        else:name,elements=kim_driver.inputs(directory,config,parameters)
        rt=kim_driver.catalog(name)
    dftb=function=='calculate' and isinstance(calculator,dict) and calculator.get('calculator')=='dftb'
    ani=function=='calculate' and isinstance(calculator,dict) and calculator.get('calculator')=='ani'
    quip=function=='calculate' and isinstance(calculator,dict) and calculator.get('calculator')=='quip'
    lmp=function=='calculate' and isinstance(calculator,dict) and calculator.get('calculator')=='lammps'
    qe=isinstance(calculator,dict) and calculator.get('calculator') in ('qe','espresso')
    if qe:
        qe_search=function=='search' and not any((use_ml,pa,smfr,search_queue))
        ionic_training=training and config.get('DFTRelax') is True and not config.get('DFTScf')
        qe_training=training and not any((pa,smfr,search_queue)) and (ionic_training or config.get('DFTScf') is True and not config.get('DFTRelax')) and not config.get('SelectDFTScf')
        qe_mode='relax' if ionic_training or qe_search else 'scf' if qe_training else parameters.get('mode')
        if qe_search and config.get('formulaType','fix')!='fix':raise ValueError('This QE search checks fixed-composition enthalpy selection, not variable-composition hull fitness')
        if not (qe_search or qe_training or function=='calculate') or qe_mode not in ('scf','relax') or set(calculator)-{'calculator','jobPrefix','mode','ppLabel','kmesh','pressure'}:raise ValueError('Select serial Quantum ESPRESSO calculation or fixed-cell search; the executable is bound by the environment, not config.yaml')
    if not isinstance(calculator, dict) or set(calculator) - (CALCULATOR|({'kmesh'} if qe else {'units'} if lmp else {'model'} if kim else set())):
        raise ValueError('Use a supported serial MainCalculator and its native stage options')
    prefixes, names = calculator.get('jobPrefix'), calculator.get('calculator')
    chain = isinstance(prefixes, list)
    if not chain:
        prefixes, names = [prefixes], [names]
    if (not isinstance(names, list) or not 1 <= len(prefixes) == len(names) <= 4
            or not all(isinstance(name, str) and name in (('qe','espresso') if qe else ('dftb',) if dftb else ('ani',) if ani else ('quip',) if quip else ('lammps',) if lmp else ('kim','KIM') if kim else ('chgnet',) if chg else ('emt', 'lj', 'nep-noselect', 'vasp','tblite','xtb','mattersim-noselect')) for name in names)
            or not all(isinstance(prefix, str) and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,63}', prefix) for prefix in prefixes)
            or len(set(prefixes)) != len(prefixes)):
        raise ValueError('Select EMT/LJ, fixed NEP, VASP, or a single Quantum ESPRESSO stage; use a distinct jobPrefix for each stage')
    # MAGUS defaults EMT to parallel when no mode is supplied. Never allow that
    # default, and do not accept any form that can select a nested scheduler.
    modes = calculator.get('mode')
    if modes != 'serial' and (not chain or modes != ['serial'] * len(names)):
        raise ValueError('Specify serial mode for every MAGUS CPU calculator stage')
    stages=list(zip(prefixes,names))
    training_data=None
    if training:
        if __package__:
            from .magus_training import check_config
        else:
            from magus_training import check_config
        ml=config.get('MLCalculator')
        if not isinstance(ml,dict) or set(ml)-CALCULATOR-{'initTimes','generation','version','cutoff','neuron'} or ml.get('jobPrefix') in prefixes:
            raise ValueError('Use a distinct NEP training stage and its native training options')
        training_data=check_config(ml,directory,config.get('symbols',[]),config)
        if (directory/'inputFold'/ml['jobPrefix']/'nep.txt').is_file():stages.append((ml['jobPrefix'],'nep-noselect'))
    elif use_ml:
        ml=config.get('MLCalculator')
        if not isinstance(ml,dict) or set(ml)-CALCULATOR or ml.get('mode')!='serial' or ml.get('calculator')!='nep-noselect':
            raise ValueError('Select a fixed NEP MLCalculator for this ML inference route; active training requires its own scheduler target')
        prefix=ml.get('jobPrefix')
        if not isinstance(prefix,str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,63}',prefix) or prefix in prefixes:
            raise ValueError('MLCalculator needs its own staged model directory')
        if any(config.get(k) not in (None, False) for k in ('DFTScf','DFTRelax','SelectDFTScf')):
            raise ValueError('Do not enable active-training stages with a fixed, non-training MLCalculator')
        stages.append((prefix,'nep-noselect'))
    observations, external = [], []
    expected_files=set()
    if training_data:expected_files.add(training_data['dataset'])
    for prefix, name in stages:
        root='inputFold/'+prefix+'/'
        if name=='dftb':
            if __package__:from . import magus_dftb as driver
            else:import magus_dftb as driver
            bound=driver.inputs(directory,config,parameters);expected_files.update([bound['template'],*bound['sk_files']]);external.append(bound);continue
        if name=='ani':
            if __package__:from . import magus_ani as driver
            else:import magus_ani as driver
            expected_files.add(root+'ani.yaml');external.append({'calculator':'ani',**driver.inputs(directory,config,parameters)});continue
        if name=='quip':
            if (directory/root/'gap.xml').is_file():
                if __package__:from . import magus_gap as driver
                else:import magus_gap as driver
            elif __package__:from . import magus_quip as driver
            else:import magus_quip as driver
            expected_files.update((root+'quip.yaml',root+driver.MODEL));external.append(driver.inputs(directory,config,parameters));continue
        if name=='lammps':
            if (directory/root/'potential.eam.alloy').is_file():
                if __package__:from . import magus_lammps_eam as lmp_driver
                else:import magus_lammps_eam as lmp_driver
                expected_files.add(root+lmp_driver.MODEL)
            elif __package__:from . import magus_lammps as lmp_driver
            else:import magus_lammps as lmp_driver
            expected_files.add(root+'in.scf');external.append(lmp_driver.inputs(directory,config,parameters));continue
        if name in ('qe','espresso'):
            if __package__:from .magus_qe import inputs as qe_inputs
            else:from magus_qe import inputs as qe_inputs
            obs=qe_inputs(directory,config,qe_mode,search=qe_search or qe_training);expected_files.update([root+'pw.'+qe_mode,*(root+p['name'] for p in obs['potentials'])])
            if ionic_training and ml.get('initTimes',2)>0:
                obs['initial_scf_template_sha256']=qe_inputs(directory,config,'scf')['template_sha256'];expected_files.add(root+'pw.scf')
            external.append(obs);continue
        if chg:
            observations.append({'calculator':name,'model':chg_runtime['checkpoint'],'sha256':chg_runtime['sha256']});continue
        if kim:
            from ase.calculators.kim.kim import get_model_supported_species
            if set(elements)-set(get_model_supported_species(rt['model']['id'])):raise ValueError('Selected KIM model does not support every frame element')
            observations.append({'calculator':name,'model':rt['model']['id'],'sha256':rt['model']['sha256']});continue
        if name=='mattersim-noselect':
            if function!='calculate' or chain:raise ValueError('Use one fixed MatterSim checkpoint for a periodic batch')
            if parameters.get('mode','relax')=='relax':
                if __package__:from .magus_mattersim_relax import settings
                else:from magus_mattersim_relax import settings
                settings(calculator)
            if __package__:from . import magus_mattersim as ms
            else:import magus_mattersim as ms
            result=ms.inputs(directory,prefix);expected_files.update((root+ms.MODEL,root+ms.TEMPLATE));observations.append(result);continue
        if name=='xtb':
            if function!='calculate' or chain or parameters.get('mode','relax')=='relax' and calculator.get('relaxLattice',True) is not False:
                raise ValueError('Use one native xTB stage for nonperiodic molecular single points or fixed-cell relaxation')
            if __package__:from .magus_xtb import inputs as xtb_inputs
            else:from magus_xtb import inputs as xtb_inputs
            expected_files.add(root+'xtb.yaml');external.append(xtb_inputs(directory,prefix,calculator.get('pressure',parameters.get('pressure',0))));continue
        if name=='tblite':
            search=function=='search' and not any((use_ml,pa,smfr,search_queue)) and config.get('formulaType','fix')=='fix'
            if chain or not (function=='calculate' or search) or (search or parameters.get('mode','relax')=='relax') and calculator.get('relaxLattice',True) is not False:
                raise ValueError('Use a single TBLite stage for calculate or fixed-composition search; set relaxLattice: false for ionic relaxation')
            if __package__:from .magus_tblite import inputs as tblite_inputs
            else:from magus_tblite import inputs as tblite_inputs
            expected_files.add(root+'tblite.yaml');external.append(tblite_inputs(directory,prefix));continue
        if name == 'vasp':
            if __package__:
                from .magus_vasp_input import inspect
            else:
                from magus_vasp_input import inspect
            expected_files.add(root+'INCAR')
            if (directory/(root+'KPOINTS')).exists():expected_files.add(root+'KPOINTS')
            xc=calculator.get('xc','PBE')
            external.append(inspect(prefix,directory,config.get('symbols'),xc,calculator.get('ppLabel')))
            continue
        if name == 'nep-noselect':
            expected_files.add(root+'nep.txt')
            path = directory / 'inputFold' / prefix / 'nep.txt'
            if path.resolve() != path or not path.is_file() or not 0 < path.stat().st_size <= 128 * 1024 * 1024:
                raise ValueError('Supply the existing NEP model under inputFold/' + prefix + '/nep.txt')
            # Import the same optional backend as MAGUS, never substitute another potential.
            from magus.calculators import _load_calculator
            _load_calculator(name)
            # A malformed/unsupported potential may terminate the C++ loader with exit(1).
            # Keep that failure in a child and return an actionable preflight error.
            import subprocess
            script = ('from pynep.calculate import NEP;import json,sys;'
                      'c=NEP(sys.argv[1]);print(json.dumps(c.calc.info["element_list"]))')
            try:
                load = subprocess.run([sys.executable, '-I', '-B', '-c', script, str(path)],
                                      capture_output=True, text=True, timeout=12, stdin=subprocess.DEVNULL)
            except subprocess.TimeoutExpired as exc:
                raise ValueError('Timed out loading this NEP model in the selected PyNEP environment') from exc
            if load.returncode != 0:
                raise ValueError('Selected PyNEP cannot load the staged model; check model format and runtime version: '+path.name)
            elements = json.loads(load.stdout)
            if not isinstance(elements,list) or set(config.get('symbols',[])) - set(elements):
                raise ValueError('The selected NEP model does not cover the configured elements')
            import hashlib
            with path.open('rb') as handle:
                digest = hashlib.sha256()
                for block in iter(lambda: handle.read(1024 * 1024), b''):
                    digest.update(block)
            observations.append({'calculator': name, 'model': path.relative_to(directory).as_posix(), 'sha256': digest.hexdigest()})
            continue
        expected_files.add(root+name+'.yaml')
        path = directory / 'inputFold' / prefix / (name + '.yaml')
        if not path.is_file() or path.resolve() != path:
            raise ValueError('Missing snapshotted calculator template: ' + str(path.relative_to(directory)))
        options = mapping(path, {'sigma', 'epsilon', 'rc', 'ro', 'smooth'} if name == 'lj' else {'pressure'} if pressure_plan and name=='emt' else set())
        if any((type(value) is not bool if key == 'smooth' else
                type(value) not in (int, float) or not math.isfinite(value)) for key, value in options.items()):
            raise ValueError('Lennard-Jones template options must be finite scalars')
    staged_models = {p.relative_to(directory).as_posix() for p in directory.glob('inputFold/*/nep.txt')}
    if staged_models != {item['model'] for item in observations if item['calculator']=='nep-noselect'}:
        raise ValueError('A supplied NEP model is not used by the configured calculator stages')
    staged={p.relative_to(directory).as_posix() for p in (directory/'inputFold').glob('*/*') if p.is_file()}
    if staged!=expected_files:raise ValueError('Supplied files do not match the selected calculator stages: '+', '.join(sorted(staged^expected_files)))
    return {'status':'passed','scope':'Staged native calculator inputs','models':observations,'external_calculators':external,
            **({'pressure_plan':pressure_plan} if pressure_plan else {}), **({'training_dataset':training_data} if training_data else {})}


def restart_preflight(root, parameters, gen):
    from magus_cpu_output import inspect_trajectory
    from magus.formula_pool import search_pool_source
    from magus.validation import inspect_input
    cfg=mapping(root/'config.yaml',None)
    if type(gen) is not int or not 2<=gen<=cfg.get('numGen',0):raise ValueError('Interrupted generation beyond the original search configuration')
    pool='formula-pool.txt' if (root/'formula-pool.txt').is_file() else None
    search_pool_source(root,str(root/pool) if pool else None,True,max_rows=10000)
    # The native validator resolves checkpoint paths against cwd, not the YAML parent.
    import os
    os.chdir(root)
    native=inspect_input(str(root/'config.yaml'),target='search',restart=True,use_ml=parameters.get('use_ml',False),formula_pool=pool)
    result={'generation':gen,'status':native['status'],'findings':native['findings'],'has_unknowns':native['has_unknowns'],'populations':{}}
    for name in ('best','good',f'keep{gen-1}',f'gen{gen-1}'):
        result['populations'][name]=inspect_trajectory(root/'results'/(name+'.traj'),root,calculated=True)
    return result


if __name__ == '__main__':
    try:
        value = json.load(sys.stdin)
        root=Path(value['directory']).resolve()
        if value['parameters'].get('kim_model'):
            # KIM writes kim.log in cwd even for metadata queries. Keep checks out of the Worker cwd.
            import os,tempfile
            with tempfile.TemporaryDirectory(prefix='aimlab-kim-check-') as tmp:
                prev=Path.cwd();os.chdir(tmp)
                try:result=check(value['function'],value['parameters'],root,local_layers=True)
                finally:os.chdir(prev)
        else:result = check(value['function'], value['parameters'], root, local_layers=True)
        if 'restart_generation' in value:
            result['restart_preflight'] = restart_preflight(root, value['parameters'], value['restart_generation'])
    except (ImportError, OSError, TypeError, ValueError, RuntimeError, IndexError, yaml.YAMLError) as error:
        result = {'status': 'failed', 'message': str(error)[:1000]}
    print(json.dumps(result))
