"""Trace a native fixed-composition MAGUS search back to each TBLite optimizer trajectory."""
import json
from pathlib import Path
import sys

import numpy as np
from ase.build import niggli_reduce
from ase.io import read
from ase.io.trajectory import Trajectory
from ase.units import GPa

if __package__:
    from . import magus_tblite as tb
    from .magus_cpu_output import identity, publish
else:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import magus_tblite as tb
    from magus_cpu_output import identity, publish

REPORT = 'tblite-search.json'


def main():
    from magus.search.search import Magus
    original = Magus.set_current_pop

    def evaluate(search, population):
        calc = search.main_calculator
        base = calc.calc_dir
        target = Path(base) / f'gen{search.curgen}'
        target.mkdir(exist_ok=False)
        calc.calc_dir = str(target)
        try:
            return original(search, population)
        finally:
            calc.calc_dir = base

    Magus.set_current_pop = evaluate
    try:
        tb.main()
    finally:
        Magus.set_current_pop = original


def same_geometry(a, b):
    return (np.array_equal(a.numbers, b.numbers) and a.pbc.all() and b.pbc.all() and
            np.allclose(a.cell, b.cell, rtol=0, atol=1e-9) and tb.displacement(a, b) < 1e-8)


def observe(root, cfg, last_generation):
    calc = cfg['MainCalculator']; stage = calc['jobPrefix']; bound = tb.inputs(root, stage)
    if cfg.get('numGen', last_generation) != last_generation:
        raise ValueError('Missing configured TBLite search generations')
    pressure = calc.get('pressure', 0.0); eps = calc.get('eps', 0.05)
    generations, expected_best, files = [], [], {}
    previous_good, parents, evaluated = set(), set(), {}

    def track(name):
        path = root / name
        files[name] = identity(path, root)['sha256']
        return path

    def population(kind, number=''):
        return read(track(f'results/{kind}{number}.traj'), ':')

    def selected(kind, number, allowed):
        ids = []
        for a in population(kind, number):
            key = a.info['identity']
            if key not in allowed or not same_geometry(a, evaluated[key]) or any(
                    not np.array_equal(a.info[k], evaluated[key].info[k]) for k in ('energy','forces','stress','enthalpy')):
                raise ValueError(f'{kind}{number} does not match a calculated TBLite candidate: {key}')
            ids.append(key)
        return ids

    for n in range(1, last_generation+1):
        init, raw = population('init', n), population('raw', n)
        if not init or [a.info['identity'] for a in init] != [a.info['identity'] for a in raw]:
            raise ValueError('Missing or reordered TBLite candidate')
        rows = []; current = set()
        for i, (before, after) in enumerate(zip(init, raw)):
            key = before.info['identity']; lineage = before.info.get('parents') or []
            if not isinstance(key, str) or key in evaluated or not isinstance(lineage, list) or not set(lineage) <= parents:
                raise ValueError('Untraceable TBLite candidate or parent: '+str(key))
            e, forces, stress = tb.labels(after); fmax = float(np.linalg.norm(forces, axis=1).max())
            enthalpy = (e + pressure*GPa*after.get_volume())/len(after)
            if not np.isclose(after.info['enthalpy'], enthalpy, atol=1e-8, rtol=0):
                raise ValueError('Search enthalpy does not match TBLite E+PV per atom')
            source = before.copy(); niggli_reduce(source)  # Native Bulk.for_calculate reduces the initial cell.
            name = f'calcFold/{stage}/gen{n}/frame-{i:04d}.traj'
            with Trajectory(track(name)) as history:
                if not 1 <= len(history) <= calc.get('maxStep',100)+1 or not same_geometry(source,history[0]) or not same_geometry(after,history[-1]):
                    raise ValueError('Mismatched optimization history for '+key)
                end = history[-1]
                if (not np.isclose(e,end.get_potential_energy(),rtol=0,atol=1e-8) or
                        not np.allclose(forces,end.get_forces(),rtol=0,atol=1e-8) or not np.allclose(stress,end.get_stress(),rtol=0,atol=1e-8)):
                    raise ValueError('Final optimizer labels differ from raw candidate '+key)
                rows.append({'id':key,'origin':before.info.get('origin'),'parents':lineage,'index':i,'steps':len(history)-1,
                             'force_converged':fmax<eps,'energy_eV':e,'enthalpy_eV_atom':float(after.info['enthalpy']),
                             'max_force_eV_A':fmax,'max_displacement_A':tb.displacement(source,after),'history':name})
            current.add(key); evaluated[key] = after
        gen = selected('gen',n,current); good = selected('good',n,set(gen)|previous_good); keep = selected('keep',n,set(good))
        doc = json.loads(track(f'results/selection{n}.json').read_bytes()); events = doc['events']
        excluded = {v['identity'] for v in events if v['stage']=='gen' and v['reason'] in ('duplicate','failed_check')}
        if (doc.get('complete') is not True or doc.get('generation')!=n or doc.get('final_stage')!='raw' or excluded!=current-set(gen) or
                any(v.get('representative') not in evaluated for v in events if v['reason']=='duplicate')):
            raise ValueError('Native selection does not explain TBLite population filtering')
        replacements = {v['identity']:v['representative'] for v in events if v['stage']=='good' and v['reason']=='duplicate'}
        parents = set(keep)|{replacements.get(k,k) for k in gen}; previous_good = set(good)
        lowest = min(evaluated[k].info['enthalpy'] for k in good)
        expected_best.extend(k for k in good if evaluated[k].info['enthalpy']==lowest)
        generations.append({'generation':n,'candidates':rows,'population':gen,'good':good,'keep':keep,'events':events})
    best = selected('best','',evaluated)
    if best!=expected_best or selected('good','',previous_good)!=generations[-1]['good']:
        raise ValueError('Best or final TBLite population differs from the generation records')
    report = {**bound,'mode':'tblite-search','runtime':tb.runtime(),'pressure_GPa':pressure,'force_threshold_eV_A':eps,
              'config_sha256':identity(root/'config.yaml',root)['sha256'],'final_sha256':files[f'results/gen{last_generation}.traj'],
              'generations':generations,'best':best,'files':files}
    publish(root/REPORT,json.dumps(report,sort_keys=True,allow_nan=False).encode());return report


if __name__ == '__main__':
    main()
