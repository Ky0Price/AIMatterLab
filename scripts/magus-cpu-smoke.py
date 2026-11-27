"""Opt-in native CPU acceptance for the six MAGUS worker routes.

Run in Linux with the target MAGUS virtual environment and a clean editable
checkout. The output is a new test root, never an existing worker namespace.
"""
import argparse
import importlib.util
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend' / 'worker'))
from studio_worker.compute.service import Service
from studio_worker.infrastructure.util import atomic_json
from studio_worker.tools.magus_adapter import ENGINES, source_manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source-report', type=Path, required=True)
    parser.add_argument('--repo', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    opts = parser.parse_args()
    repo, output = opts.repo.resolve(), opts.output.resolve()
    if output.is_relative_to(repo):
        parser.error('Evidence must be outside the MAGUS checkout')
    source = json.loads(opts.source_report.read_text(encoding='utf-8-sig'))
    if source.get('status') != 'passed' or source.get('id') != 'magus':
        parser.error('A passing inspectAimlabSource JSON report is required')
    source_binding = {key: source[key] for key in ('source_commit', 'manifest_sha256', 'declaration_sha256', 'files')}
    source_manifest({'repositories': {'magus': str(repo)}, 'magus_source': source_binding})
    output.mkdir(parents=True, exist_ok=False)
    inputs = output / 'inputs'
    inputs.mkdir()
    suite = importlib.util.spec_from_file_location('magus_cases', repo / 'aimlab-tools/tests/run.py')
    cases = importlib.util.module_from_spec(suite)
    suite.loader.exec_module(cases)
    import yaml
    cases.yaml = yaml
    from ase.build import bulk
    from ase.io import write

    gen_cfg = cases.generation_config()
    search_cfg = {**gen_cfg, 'initSize': 4, 'popSize': 4, 'numGen': 1, 'saveGood': 1,
                  'MainCalculator': cases.calculator_config()}
    calc_cfg = {'symbols': ['Al'], 'formula': [4], 'MainCalculator': cases.calculator_config()}
    chain_cfg = {**calc_cfg, 'MainCalculator': cases.calculator_config(['emt', 'lj'])}
    import shutil
    seed_src = repo / 'examples/01--5-host-guest/POSCAR'
    shutil.copyfile(seed_src, inputs / 'Li.vasp')
    seed_cfg = {**gen_cfg, 'symbols':['Li'], 'min_n_atoms':20, 'max_n_atoms':64, 'distanceMatrix':[[1.0]],
                'OffspringCreator':{'guestperiod':{'ratios':[[3,2],[3,4]]}}}
    search_cfg['OffspringCreator'] = {'chainslide':{'prob':0.10}}
    for name, data in [('generation', gen_cfg), ('seed', seed_cfg), ('search', search_cfg), ('calculate', calc_cfg), ('chain', chain_cfg)]:
        (inputs / (name + '.yaml')).write_text(yaml.safe_dump(data), encoding='utf-8')
    cases.templates(inputs)
    write(inputs / 'Al.traj', bulk('Al', 'fcc', a=4.05, cubic=True))
    (inputs / 'error.txt').write_text("ModuleNotFoundError: No module named 'torch'\n", encoding='utf-8')
    emt = {'inputFold/EMT/emt.yaml': str(inputs / 'inputFold/EMT/emt.yaml')}
    lj = {'inputFold/LJ/lj.yaml': str(inputs / 'inputFold/LJ/lj.yaml')}
    records, routes = [], []
    service = Service(output / 'worker', schedule=False)
    try:
        from studio_worker.transport.routes import dispatch
        setup = dispatch(service, 'POST', '/api/tool-magus/environment', {
            'name': 'Isolated MAGUS CPU', 'source_root': str(repo), 'python': sys.executable,
            'magus_source': source_binding}, admin=True)
        atomic_json(output / 'registration.json', setup)
        if setup['status'] != 'observed':
            raise ValueError(setup)
        env = service.store.get('environment', setup['environment_id'])
        service.register_project({'id': 'magus-smoke', 'name': 'MAGUS CPU smoke', 'policy': {'engines': list(ENGINES),
            'input_roots': [str(inputs)], 'environments': [env['id']], 'max_seconds': 90}})
        observed = service.probe({'environment_id': env['id'], 'engine': 'magus.doctor'})
        atomic_json(output / 'probe.json', observed)
        shared = {'structures.traj': str(inputs / 'Al.traj')}
        routes = [
            ('generate-serial', 'generate', {'config.yaml': str(inputs / 'generation.yaml')}, {'number': 3}),
            ('generate-processes', 'generate', {'config.yaml': str(inputs / 'generation.yaml')}, {'number': 3, 'workers': 2}),
            ('generate-hg', 'generate', {'config.yaml':str(inputs/'seed.yaml'), 'seed.vasp':str(inputs/'Li.vasp')}, {'workers':2}),
            ('calculate-scf', 'calculate', {'config.yaml': str(inputs / 'calculate.yaml'), **shared, **emt}, {'mode': 'scf'}),
            ('calculate-relax', 'calculate', {'config.yaml': str(inputs / 'chain.yaml'), **shared, **emt, **lj}, {}),
            ('search', 'search', {'config.yaml': str(inputs / 'search.yaml'), **emt}, {}),
            ('validate', 'validate', {'config.yaml': str(inputs / 'generation.yaml')}, {'target': 'generate'}),
            ('doctor', 'doctor', {}, {'scheduler': 'none'}),
            ('explain-error', 'explain-error', {'log.txt': str(inputs / 'error.txt')}, {}),
        ]
        for key, function, files, parameters in routes:
            entry = {'id': key, 'status': 'not_run'}
            records.append(entry)
            try:
                run = service.prepare({'project_id': 'magus-smoke', 'environment_id': env['id'], 'engine': 'magus.' + function,
                    'gpu': 0, 'max_seconds': 90, 'idempotency_key': key, 'inputs': files, 'parameters': parameters})
                entry['run_id'] = run['id']
                run = service.validate(run['id'])
                if run['status'] != 'ready' or run['validation']['status'] != 'passed':
                    raise ValueError(run['validation'])
                dispatch(service, 'POST', '/api/run/submit', {'run_id':run['id']})
                deadline = time.monotonic() + run['max_seconds'] + 10
                while True:
                    service.tick()
                    run = service.store.run(run['id'])
                    if run['status'] in ('succeeded', 'failed', 'cancelled'):
                        break
                    if time.monotonic() > deadline:
                        service.cancel(run['id'])
                        raise TimeoutError('No terminal receipt in bounded acceptance window')
                    time.sleep(.15)
                entry.update(exit=run.get('exit'), output_validation=run.get('output_validation'), directory=run['directory'])
                if run['status'] != 'succeeded' or run.get('output_validation', {}).get('status') != 'passed':
                    raise ValueError(run.get('error') or run.get('output_validation') or run.get('exit'))
                names = ['report.json'] if function in ('validate','doctor','explain-error') else [run['output_validation']['path']]
                if function=='search':
                    names += ['log.txt','search-results.json','results/selection1.json','host_guest_history.json']
                    history=json.loads((Path(run['directory'])/'results/host_guest_history.json').read_bytes())
                    entry['history_candidates']=len(history['candidates']); entry['unpaired_frames']=len(history['unpaired_frames'])
                    if not entry['history_candidates'] or entry['unpaired_frames']: raise ValueError('Incomplete host-guest history in the test search')
                collected = service.collect(run['id'], names)
                entry['files'] = {a['name']: a['sha256'] for a in collected['artifacts'] if a.get('sha256')}
                if set(names) != entry['files'].keys(): raise ValueError('Missing collected output')
                if key=='generate-hg':
                    from ase.io import read
                    entry['atom_counts'] = [len(frame) for frame in read(Path(run['directory'])/'results/gen.traj', ':')]
                    if entry['atom_counts'] != [56,64]: raise ValueError('Unexpected Li approximant sizes')
                entry['status'] = 'passed'
            except (OSError, TypeError, ValueError, TimeoutError) as error:
                entry.update(status='failed', error=str(error))
            print(key + ': ' + entry['status'] + (' – ' + entry['error'] if 'error' in entry else ''), flush=True)
    finally:
        atomic_json(output / 'report.json', {'scope': 'Local Worker prepare/validate/submit/collect; not desktop or scientific accuracy',
            'source_commit': source['source_commit'], 'declaration_sha256': source['declaration_sha256'],
            'status': 'passed' if len(records) == len(routes) and all(case['status'] == 'passed' for case in records) else 'failed', 'cases': records})
        service.close()
        service.store.db.close()
    return 0 if all(case['status'] == 'passed' for case in records) else 1


if __name__ == '__main__':
    sys.exit(main())
