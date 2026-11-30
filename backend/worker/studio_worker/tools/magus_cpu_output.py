"""Bounded trajectory checks in the selected MAGUS interpreter."""
import json
import re
import sys
from pathlib import Path

import numpy as np
from ase.io.trajectory import Trajectory


def inspect_trajectory(path, root, *, calculated=False, expected_pairs=None, host_guest=False):
    if path.resolve() != path or not path.is_relative_to(root) or not path.is_file():
        raise ValueError('Missing or linked MAGUS trajectory: ' + path.name)
    if path.stat().st_size > 128 * 1024 * 1024:
        raise ValueError('MAGUS trajectory exceeds output inspection budget')
    with Trajectory(path, 'r') as trajectory:
        count = len(trajectory)
        if not 1 <= count <= 1000:
            raise ValueError('MAGUS trajectory has an unsupported frame count: ' + path.name)
        if expected_pairs is not None and count != len(expected_pairs):
            raise ValueError('Expected one frame per host/guest repeat pair')
        for index, atoms in enumerate(trajectory):
            if expected_pairs is not None:
                op = atoms.info.get('host_guest_operation', {})
                if [op.get('host_repeats'), op.get('guest_repeats')] != expected_pairs[index] or not atoms.pbc.all():
                    raise ValueError('Seeded frame does not match the requested repeat pair')
            if host_guest and atoms.info.get('host_guest', {}).get('status') not in ('detected','ambiguous','not_detected'):
                raise ValueError('Missing host–guest classification in search trajectory')
            if (not 1 <= len(atoms) <= 256 or atoms.cell.rank != 3
                    or not np.isfinite(atoms.positions).all() or not np.isfinite(atoms.cell).all()
                    or not atoms.get_volume() > 0):
                raise ValueError('Invalid atomic coordinates or cell: ' + path.name)
            if calculated:
                energy = atoms.info['energy'] if 'energy' in atoms.info else atoms.get_potential_energy()
                forces = atoms.info['forces'] if 'forces' in atoms.info else atoms.get_forces()
                if not np.isscalar(energy) or not np.isfinite(energy) or np.shape(forces) != (len(atoms), 3) or not np.isfinite(forces).all():
                    raise ValueError('Missing or nonfinite energy/forces: ' + path.name)
    return count


def identity(path, root):
    import hashlib
    if path.resolve(strict=True) != path or not path.is_relative_to(root) or not path.is_file() or path.stat().st_size > 128*1024*1024:
        raise ValueError('Invalid MAGUS result file: ' + path.name)
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        while block := stream.read(1024*1024):
            digest.update(block)
    return {'sha256':digest.hexdigest(), 'size':path.stat().st_size}


def publish(path, payload):
    try:
        with path.open('xb') as stream:
            stream.write(payload)
    except FileExistsError:
        if path.resolve(strict=True) != path or not path.is_file() or path.stat().st_size != len(payload) or path.read_bytes() != payload:
            raise ValueError('MAGUS results index differs from inspected artifacts')


def check(engine, directory, parameters, *, search_queue=None, local_layers=False):
    if engine in ('magus.mutate','magus.tool'):
        if __package__:from .magus_structure_ops import inspect_output
        else:from magus_structure_ops import inspect_output
        return inspect_output(engine.split('.')[1],parameters,directory)
    artifacts = {}
    consumed = {}
    training = {};dftb=None;pressure=None;ani=None;quip=None;lmp=None;qe=None;tb=None;xtb=None;msim=None;layer=None;kim=None;chg=None;mol=None
    if engine == 'magus.generate':
        path = directory / 'gen.traj'
        from magus_cpu_input import GENERATION, mapping
        config = mapping(directory / 'config.yaml', None);fields=GENERATION | {'HGDectector','OffspringCreator','distanceMatrix'}
        if local_layers and config.get('structureType')=='layer':
            import magus_layer_generate as layers
            fields |= layers.FIELDS
        if local_layers and config.get('molMode') is True:
            import magus_molecular_generate as blocks
            fields |= blocks.FIELDS
        if set(config)-fields:raise ValueError('Unsupported fields in generation result configuration')
        pairs = config['OffspringCreator']['guestperiod']['ratios'] if (directory / 'seed.vasp').exists() else None
        count = inspect_trajectory(path, directory, expected_pairs=pairs)
        if count != parameters.get('number', len(pairs) if pairs else 10):
            raise ValueError('MAGUS generation returned a different number of structures')
        if local_layers and config.get('molMode') is True:
            mol=blocks.observe(directory,config);artifacts.update(mol['files']);artifacts[blocks.REPORT]=identity(directory/blocks.REPORT,directory)
        if local_layers and config.get('structureType')=='layer':
            layer=layers.observe(directory,config);artifacts[layers.REPORT]=identity(directory/layers.REPORT,directory)
            for name in ('log.txt',layer['pool']):artifacts[name]=layer['files'][name]
    elif engine == 'magus.calculate':
        path = directory / 'out.traj'
        count = inspect_trajectory(path, directory, calculated=True)
        original = directory / 'structures.traj'
        if count != inspect_trajectory(original, directory):
            raise ValueError('MAGUS calculation did not return every input frame')
        with Trajectory(original) as before, Trajectory(path) as after:
            for source, result in zip(before, after):
                if sorted(source.numbers) != sorted(result.numbers):
                    raise ValueError('MAGUS calculation changed frame composition')
        consumed['structures'] = {**identity(original, directory), 'frames':count}
        if parameters.get('pressure_report') is True:
            import magus_pressure as driver
            from magus_cpu_input import mapping
            pressure=driver.observe(directory,mapping(directory/'config.yaml',None),parameters)
            for n in (driver.REPORT,driver.TRACE):artifacts[n]=identity(directory/n,directory)
        if any((directory/'inputFold').glob('*/dftb.yaml')):
            import magus_dftb as driver
            from magus_cpu_input import mapping
            dftb=driver.observe(directory,mapping(directory/'config.yaml',None),parameters);artifacts.update(dftb['files'])
            for n in (driver.REPORT,driver.TRACE):artifacts[n]=identity(directory/n,directory)
        if any((directory/'inputFold').glob('*/ani.yaml')):
            import magus_ani as driver
            from magus_cpu_input import mapping
            ani=driver.observe(directory,mapping(directory/'config.yaml',None),parameters)
            for n in (driver.REPORT,driver.LOADED):artifacts[n]=identity(directory/n,directory)
        if any((directory/'inputFold').glob('*/quip.yaml')):
            if any((directory/'inputFold').glob('*/gap.xml')):import magus_gap as driver
            else:import magus_quip as driver
            from magus_cpu_input import mapping
            quip=driver.observe(directory,mapping(directory/'config.yaml',None),parameters)
            for n in (driver.REPORT,driver.LOADED):artifacts[n]=identity(directory/n,directory)
        if any((directory/'inputFold').glob('*/in.scf')):
            if any((directory/'inputFold').glob('*/potential.eam.alloy')):import magus_lammps_eam as driver
            else:import magus_lammps as driver
            from magus_cpu_input import mapping
            lmp=driver.observe(directory,mapping(directory/'config.yaml',None),parameters);artifacts.update(lmp['files'])
            for n in (driver.REPORT,'lammps-runtime.json'):artifacts[n]=identity(directory/n,directory)
        if parameters.get('chgnet_device'):
            if parameters.get('mode')=='relax':import magus_chgnet_relax as driver
            else:import magus_chgnet as driver
            from magus_cpu_input import mapping
            chg=driver.observe(directory,mapping(directory/'config.yaml',None),parameters);artifacts.update(chg.get('files',{}))
            for name in (driver.REPORT,driver.LOADED):artifacts[name]=identity(directory/name,directory)
        if parameters.get('kim_model'):
            import magus_kim as driver
            from magus_cpu_input import mapping
            kim=driver.observe(directory,mapping(directory/'config.yaml',None),parameters);artifacts.update(kim['files'])
            for name in (driver.REPORT,driver.LOADED):artifacts[name]=identity(directory/name,directory)
        if any((directory/'inputFold').glob('*/mattersim_setting.yaml')):
            if parameters.get('mode','relax')=='relax':import magus_mattersim_relax as driver
            else:import magus_mattersim as driver
            from magus_cpu_input import mapping
            msim=driver.observe(directory,mapping(directory/'config.yaml',None),parameters)
            for name in (driver.REPORT,driver.LOADED):artifacts[name]=identity(directory/name,directory)
            artifacts.update(msim.get('files',{}))
        if any((directory/'inputFold').glob('*/xtb.yaml')):
            import magus_xtb as driver
            from magus_cpu_input import mapping
            xtb=driver.observe(directory,mapping(directory/'config.yaml',None),parameters);artifacts[driver.REPORT]=identity(directory/driver.REPORT,directory)
        if any((directory/'inputFold').glob('*/tblite.yaml')):
            import magus_tblite as driver
            from magus_cpu_input import mapping
            tb=driver.observe(directory,mapping(directory/'config.yaml',None),parameters);artifacts[driver.REPORT]=identity(directory/driver.REPORT,directory)
        if any((directory/'inputFold').glob('*/pw.*')):
            from magus_cpu_input import mapping
            if parameters.get('mode')=='relax':import magus_qe_relax as driver
            else:import magus_qe as driver
            qe=driver.observe(directory,mapping(directory/'config.yaml',None));artifacts[driver.REPORT]=identity(directory/driver.REPORT,directory)
    else:
        log = directory / 'log.txt'
        if log.resolve() != log or not log.is_file() or not 0 < log.stat().st_size <= 16 * 1024 * 1024:
            raise ValueError('Missing, linked or oversized MAGUS search log')
        with log.open('rb') as stream:
            stream.seek(max(0, log.stat().st_size - 65536))
            if b'Maximum number of generation reached' not in stream.read(65536):
                raise ValueError('MAGUS search has no normal termination marker')
        results = directory / 'results'
        if not results.is_dir() or results.resolve() != results:
            raise ValueError('Missing or linked MAGUS search results')
        generations = {int(match[1]): item for item in results.glob('gen*.traj')
                       if (match := re.fullmatch(r'gen([1-9][0-9]{0,2})\.traj', item.name))}
        if not generations or set(generations) != set(range(1, max(generations) + 1)):
            raise ValueError('MAGUS search has missing generation trajectories')
        from magus_cpu_input import GENERATION, POPULATION, mapping
        from magus.host_guest_config import host_guest_operator_settings
        fields = GENERATION | POPULATION | {'HGDectector','OffspringCreator','distanceMatrix','MainCalculator','MLCalculator','DFTScf','DFTRelax','SelectDFTScf'}
        if parameters.get('staged_search'):
            from magus_search_operators import FIELDS as ga_fields
            from magus_search_fitness import FIELDS as fitness_fields
            fields |= ga_fields | fitness_fields | {'check_seed','Comparator','Fingerprint'}
        if parameters.get('train_nep'):fields |= {'poolSize','initNum','minNum'}
        if search_queue is not None:fields |= {'generator'}
        if parameters.get('use_parallel'):
            import magus_pamagus as parallel
            fields |= parallel.FIELDS
        if parameters.get('use_smfr'):
            import magus_smfr as sm
            fields |= sm.FIELDS
        if parameters.get('binary_hull'):
            import magus_binary_hull as hull
            fields |= hull.FIELDS
        config = mapping(directory/'config.yaml',fields)
        if parameters.get('binary_hull'):
            binary=hull.observe(directory,config,max(generations));artifacts[hull.REPORT]=identity(directory/hull.REPORT,directory)
        if parameters.get('kim_model'):
            import magus_kim_search as driver
            kim=driver.observe(directory,config,parameters,max(generations));artifacts.update(kim['files']);artifacts[driver.REPORT]=identity(directory/driver.REPORT,directory)
        if config.get('MainCalculator',{}).get('calculator')=='tblite':
            import magus_tblite_search as driver
            tb=driver.observe(directory,config,max(generations));artifacts[driver.REPORT]=identity(directory/driver.REPORT,directory)
        if not parameters.get('use_ml') and config.get('MainCalculator',{}).get('calculator') in ('qe','espresso'):
            import magus_qe_search as qes
            qe=qes.observe(directory,config);artifacts[qes.REPORT]=identity(directory/qes.REPORT,directory)
        if parameters.get('use_smfr'):
            smfr=sm.inspect(directory,config);artifacts[sm.REPORT]=identity(directory/sm.REPORT,directory)
        if parameters.get('use_parallel'):
            path=directory/parallel.REPORT;artifacts[path.name]=identity(path,directory)
            pa=json.loads(path.read_bytes());parallel.inputs(config,parameters)
            if (pa['mode']!='native-pamagus' or pa['config_sha256']!=identity(directory/'config.yaml',directory)['sha256'] or pa['final_sha256']!=identity(generations[max(generations)],directory)['sha256'] or len(pa['generations'])!=config['numGen']):raise ValueError('PaMagus receipts differ from the native search')
        if search_queue is not None and config.get('generator') != search_queue:
            raise ValueError('Queue generation configuration changed')
        if parameters.get('train_nep'):
            from magus_training import observe_training
            training=observe_training(directory,config,identity)
            artifacts.update(training.pop('artifacts'))
            if config.get('MainCalculator',{}).get('calculator') in ('qe','espresso'):
                import magus_qe_training as qet
                qe=qet.observe(directory,config,training);artifacts[qet.REPORT]=identity(directory/qet.REPORT,directory)
        enabled, _ = host_guest_operator_settings(config)
        for gen, traj in sorted(generations.items()):
            selection = results / f'selection{gen}.json'
            if selection.resolve() != selection or not selection.is_file() or selection.stat().st_size > 8*1024*1024:
                raise ValueError('Missing or invalid MAGUS selection record')
            record = json.loads(selection.read_bytes())
            if record.get('generation') != gen or record.get('complete') is not True:
                raise ValueError('Incomplete MAGUS selection record')
            count = inspect_trajectory(traj, directory, calculated=True, host_guest=bool(enabled))
            if parameters.get('use_ml'):
                ml_raw=results/f'mlraw{gen}.traj'
                inspect_trajectory(ml_raw,directory,calculated=True)
                artifacts[ml_raw.relative_to(directory).as_posix()]=identity(ml_raw,directory)
            for artifact in (selection, traj):
                artifacts[artifact.relative_to(directory).as_posix()] = identity(artifact, directory)
        path = generations[max(generations)]
        history = {'status':'not_run'}
        if enabled:
            # Bound the optional geometry comparison separately from native search acceptance.
            stages = [p for p in results.iterdir() if re.fullmatch(r'(init|raw|mlraw|mlgen|gen|good|keep)[0-9]+\.traj', p.name)]
            small = len(generations)<=4 and all(p.resolve()==p and p.is_file() for p in stages) and sum(p.stat().st_size for p in stages)<=2*1024*1024
            if small:
                from magus.entrypoints.host_guest_history import describe
                precision = float(config.get('symprec', 0.1))
                rows, issues = describe(results, precision)
                history_path = directory / 'host_guest_history.json'
                publish(history_path,json.dumps({'symprec_A':precision,'candidates':rows,'unpaired_frames':issues},allow_nan=False,default=lambda x:x.tolist()).encode())
                artifacts[history_path.name] = identity(history_path,directory)
                history = {'status':'observed','candidates':len(rows),'unpaired_frames':len(issues),'file':history_path.name}
        artifacts['log.txt'] = identity(log, directory)
        # Represent the upstream directory port by a bounded file inventory for DAG edges.
        index = directory / 'search-results.json'
        payload = json.dumps({'generations':len(generations), 'files':artifacts, 'host_guest_history':history}, sort_keys=True).encode()
        publish(index, payload)
        artifacts[index.name] = identity(index, directory)
    name = path.relative_to(directory).as_posix()
    artifacts[name] = {**identity(path, directory), 'frames':count}
    return {'status': 'passed', 'path': name, 'frames': count, 'artifacts':artifacts, 'consumed':consumed, **({'layer_geometry':layer} if layer else {}), **({'molecular_geometry':mol} if mol else {}), **({'binary_hull':binary} if parameters.get('binary_hull') else {}), **({'mattersim':msim} if msim else {}), **({'chgnet':chg} if chg else {}), **({'dftb':dftb} if dftb else {}), **({'pressure_report':pressure} if pressure else {}), **({'ani':ani} if ani else {}), **({'quip':quip} if quip else {}), **({'lammps':lmp} if lmp else {}), **({('kim_search' if engine=='magus.search' else 'kim'):kim} if kim else {}), **({'xtb':xtb} if xtb else {}), **({('tblite_search' if engine=='magus.search' else 'tblite'):tb} if tb else {}), **({qe['mode'].replace('-','_'):qe} if qe else {}), **({'training':training} if training else {}), **({'parallel_search':pa} if parameters.get('use_parallel') else {}), **({'smfr':smfr} if parameters.get('use_smfr') else {}),
            'scope': 'Molecular composition and periodic block geometry; see per-frame identification. No energies calculated.' if mol else 'Generated layer composition and geometry; no energy or forces calculated' if layer else 'Required artifacts and finite atomic/energy/force data, not scientific accuracy or convergence',
            'scientific_status': 'not_run'}


if __name__ == '__main__':
    data = json.load(sys.stdin)
    root=Path(data['directory']).resolve()
    if data['parameters'].get('kim_model'):
        import os,tempfile
        with tempfile.TemporaryDirectory(prefix='aimlab-kim-inspect-') as tmp:
            prev=Path.cwd();os.chdir(tmp)
            try:result=check(data['engine'],root,data['parameters'],local_layers=True)
            finally:os.chdir(prev)
    else:result=check(data['engine'],root,data['parameters'],local_layers=True)
    print(json.dumps(result))
