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


def check(engine, directory, parameters):
    artifacts = {}
    consumed = {}
    if engine == 'magus.generate':
        path = directory / 'gen.traj'
        from magus_cpu_input import GENERATION, mapping
        config = mapping(directory / 'config.yaml', GENERATION | {'HGDectector','OffspringCreator','distanceMatrix'})
        pairs = config['OffspringCreator']['guestperiod']['ratios'] if (directory / 'seed.vasp').exists() else None
        count = inspect_trajectory(path, directory, expected_pairs=pairs)
        if count != parameters.get('number', len(pairs) if pairs else 10):
            raise ValueError('MAGUS generation returned a different number of structures')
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
        config = mapping(directory / 'config.yaml', GENERATION | POPULATION | {'HGDectector','OffspringCreator','distanceMatrix','MainCalculator'})
        enabled, _ = host_guest_operator_settings(config)
        for gen, traj in sorted(generations.items()):
            selection = results / f'selection{gen}.json'
            if selection.resolve() != selection or not selection.is_file() or selection.stat().st_size > 8*1024*1024:
                raise ValueError('Missing or invalid MAGUS selection record')
            record = json.loads(selection.read_bytes())
            if record.get('generation') != gen or record.get('complete') is not True:
                raise ValueError('Incomplete MAGUS selection record')
            count = inspect_trajectory(traj, directory, calculated=True, host_guest=bool(enabled))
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
    return {'status': 'passed', 'path': name, 'frames': count, 'artifacts':artifacts, 'consumed':consumed,
            'scope': 'Required artifacts and finite atomic/energy/force data, not scientific accuracy or convergence',
            'scientific_status': 'not_run'}


if __name__ == '__main__':
    data = json.load(sys.stdin)
    print(json.dumps(check(data['engine'], Path(data['directory']), data['parameters'])))
