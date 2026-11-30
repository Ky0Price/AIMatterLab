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
    parser.add_argument('--carbon-model',type=Path,help='Optional existing carbon NEP model to exercise real fixed-model calculation and search')
    parser.add_argument('--trainer',type=Path,help='Exercise only native ML training with this installed GPUMD NEP executable and a carbon reference model')
    parser.add_argument('--structure-ops',action='store_true',help='Exercise only mutation and surface slicing, with independent geometry checks')
    parser.add_argument('--substrate',action='store_true',help='Run native last-frame symmetry analysis and verify the original report')
    parser.add_argument('--getslab',action='store_true',help='Assemble native slabs and compare geometry and selective dynamics with the reference')
    parser.add_argument('--analysis-results',type=Path,help='Analyze real raw1.traj, raw2.traj and good.traj from an existing search')
    parser.add_argument('--selftest',action='store_true',help='Exercise real native wildcard and suite-specific tests, including empty discovery')
    parser.add_argument('--isolated-update',action='store_true',help='Install a candidate with the native updater; never replace the selected environment')
    parser.add_argument('--generate-pool',action='store_true',help='Verify a selected nondefault binary composition with native local parallel generate')
    opts = parser.parse_args()
    if opts.trainer and not opts.carbon_model:parser.error('--trainer requires --carbon-model')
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
            'magus_source': source_binding, **({'trainer':str(opts.trainer.resolve())} if opts.trainer else {})}, admin=True)
        atomic_json(output / 'registration.json', setup)
        if setup['status'] != 'observed':
            raise ValueError(setup)
        env = service.store.get('environment', setup['environment_id'])
        service.register_project({'id': 'magus-smoke', 'name': 'MAGUS CPU smoke', 'policy': {'engines': list(ENGINES),
            'input_roots': [str(inputs)], 'environments': [env['id']], 'max_seconds': 240 if opts.isolated_update else 90}})
        observed = service.probe({'environment_id': env['id'], 'engine': 'magus.doctor'})
        atomic_json(output / 'probe.json', observed)
        shared = {'structures.traj': str(inputs / 'Al.traj')}
        routes = [
            ('prepare','prepare',{}, {'var':True,'mol':True}),
            ('summary','summary',dict(shared),{'save':True,'prec':0.1}),
            ('checkpack','checkpack',{}, {'tocheck':'calculators'}),
            ('clean-copy','clean',{'log.txt':str(inputs/'error.txt')},{'dry_run':False,'force':True}),
            ('clean-preview','clean', {'log.txt':str(inputs/'error.txt')}, {'dry_run':True,'force':True}),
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
        if opts.carbon_model:
            from hashlib import sha256
            model=inputs/'carbon.nep';shutil.copyfile(opts.carbon_model,model)
            model_sha=sha256(model.read_bytes()).hexdigest()
            write(inputs/'C.traj',bulk('C','diamond',a=3.567,cubic=True))
            fixed={'calculator':'nep-noselect','jobPrefix':'NEP','mode':'serial','relaxLattice':False,'maxStep':2}
            for fn in ('calculate','search'):
                config={**gen_cfg,'symbols':['C'],'min_n_atoms':4,'max_n_atoms':4,'MainCalculator':fixed}
                if fn=='search':config.update(initSize=4,popSize=4,numGen=1,saveGood=1)
                p=inputs/(fn+'-nep.yaml');p.write_text(yaml.safe_dump(config),encoding='utf-8')
                files={'config.yaml':str(p),'inputFold/NEP/nep.txt':str(model)}
                if fn=='calculate':files['structures.traj']=str(inputs/'C.traj')
                routes.append((fn+'-nep',fn,files,{'mode':'scf'} if fn=='calculate' else {}))
            p=inputs/'search-ml-nep.yaml';p.write_text(yaml.safe_dump({**config,'MLCalculator':{**fixed,'jobPrefix':'ML'}}))
            routes.append(('search-ml-nep','search',{'config.yaml':str(p),'inputFold/NEP/nep.txt':str(model),'inputFold/ML/nep.txt':str(model)},{'use_ml':True}))
        if opts.trainer:
            from pynep.io import dump_nep
            from pynep.calculate import NEP
            frames=[]
            for displacement in (0.02,0.05):
                a=bulk('C','diamond',a=3.567,cubic=True);a.positions[0,2]+=displacement;a.calc=NEP(str(model))
                a.info.update(energy=a.get_potential_energy(),forces=a.get_forces(),stress=a.get_stress());frames.append(a)
            dump_nep(str(inputs/'train.xyz'),frames)
            config.update(poolSize=4,DFTScf=True,initNum=3,minNum=2,MLCalculator={'calculator':'nep','jobPrefix':'ML','mode':'serial','initTimes':1,'generation':100,'neuron':8,'cutoff':[4,3],'relaxLattice':False,'maxStep':2})
            cfg=inputs/'search-train.yaml';cfg.write_text(yaml.safe_dump(config))
            routes=[('search-train','search',{'config.yaml':str(cfg),'inputFold/NEP/nep.txt':str(model),'inputFold/ML/train.xyz':str(inputs/'train.xyz')},{'use_ml':True,'train_nep':True})]
        if opts.structure_ops:
            from ase.io import read
            slab=bulk('Al','fcc',a=4.05,cubic=True);slab.positions+=.11*slab.cell[2];write(inputs/'slab.vasp',slab,format='vasp',direct=True)
            write(inputs/'Li.traj',read(seed_src,format='vasp'))
            slide=yaml.safe_load((seed_src.parent/'input.yaml').read_bytes());slide['OffspringCreator']={'chainslide':{'shift':0.125,'chain':'all'}}
            (inputs/'slide.yaml').write_text(yaml.safe_dump(slide))
            rattle=inputs/'rattle.yaml';rattle.write_text(yaml.safe_dump({**gen_cfg,'OffspringCreator':{'rattle':{'p':1.0,'rattle_range':.2}}}))
            routes=[('mutate-rattle','mutate',{'config.yaml':str(rattle),**shared},{'operators':['rattle'],'number':2}),
                    ('mutate-chainslide','mutate',{'config.yaml':str(inputs/'slide.yaml'),'structures.traj':str(inputs/'Li.traj')},{'operators':['chainslide'],'number':1}),
                    ('slice-slab','tool',{'Ref/inputslab.vasp':str(inputs/'slab.vasp')},{'mode':'inputslab','slices':[0,.5,1]})]
        if opts.substrate:
            from ase.io import read
            example=repo/'examples/06--2-SnO2_4x1_110/Ref/layerslices.traj';layers=read(example,':')
            ordered=inputs/'selected-layers.traj';write(ordered,[layers[0],layers[2],layers[1]])
            original=inputs/'original.traj';shutil.copyfile(example,original)
            routes=[('mine-original','tool',{'Ref/layerslices.traj':str(original)},{'mode':'mine-substrate'}),('mine-reordered','tool',{'Ref/layerslices.traj':str(ordered)},{'mode':'mine-substrate'})]
        if opts.getslab:
            surface=repo/'examples/06--2-SnO2_4x1_110';files={}
            for name in ('input.yaml','Ref/layerslices.traj','Ref/refslab.traj'):
                target=inputs/Path(name).name;shutil.copyfile(surface/name,target);files[name]=str(target)
            cfg=yaml.safe_load((surface/'input.yaml').read_bytes());cfg['vacuum_thickness']=14
            changed=inputs/'vacuum14.yaml';changed.write_text(yaml.safe_dump(cfg))
            from ase.io import read
            cfg.update(buffer=False,vacuum_thickness=10,modification={'adsorb':{'Sn':[1],'O':[1]}});dual=inputs/'no-buffer.yaml';dual.write_text(yaml.safe_dump(cfg));layers=read(files['Ref/layerslices.traj'],':');pair=inputs/'two-layers.traj';write(pair,[layers[0],layers[2]])
            routes=[('slab-reference','tool',files,{'mode':'getslab'}),('slab-vacuum14','tool',{**files,'input.yaml':str(changed)},{'mode':'getslab'}),('slab-no-buffer','tool',{**files,'input.yaml':str(dual),'Ref/layerslices.traj':str(pair)},{'mode':'getslab'})]
        if opts.analysis_results:
            from magus_analysis_acceptance import stage
            files=stage(opts.analysis_results,inputs);routes=[('analyze-plain','tool',{k:v for k,v in files.items() if k!='results/raw2.traj'},{'mode':'analyze','generations':1}),('analyze-exports','tool',files,{'mode':'analyze','generations':2,'excel':True,'plot':True,'labels':'random'})]
        if opts.isolated_update:
            env_before=json.loads(json.dumps(service.store.list('environment')));policy_before=service.store.get('project','magus-smoke')['policy'];routes=[('update-force','update',{}, {'force':True}),('update-user','update',{}, {'user':True,'force':True}),('update-default','update',{}, {})]
        if opts.selftest:
            routes=[(name,'test',{},params) for name,params in [('test-one',{'totest':'formula_pool'}),('test-pattern',{'totest':'generator_*'}),('test-empty',{'totest':'no_such_suite'}),('test-all',{})]]
        if opts.generate_pool:
            from magus_pool_acceptance import stage,compare
            bound=stage(inputs);routes=[('generate-selected-pool','generate',{'config.yaml':bound['config'],'formula-pool.txt':bound['formula-pool']},{'number':12,'workers':2,'chunk_size':2})]
        for key, function, files, parameters in routes:
            entry = {'id': key, 'status': 'not_run'}
            records.append(entry)
            try:
                run = service.prepare({'project_id': 'magus-smoke', 'environment_id': env['id'], 'engine': 'magus.' + function,
                    'gpu': 0, 'max_seconds': 240 if opts.isolated_update else 90, 'idempotency_key': key, 'inputs': files, 'parameters': parameters})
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
                if opts.isolated_update and key=='update-default' and run['status']=='failed':
                    import hashlib
                    root=Path(run['directory'])/'results';log=(root/'update-native.log').read_bytes();assert all(s in log for s in (b'Update Failed!',b'Native MAGUS update exit: 0',b'Native update did not install')),log[-3000:];assert not (root/'update-candidate.json').exists();assert service.store.list('environment')==env_before and service.store.get('project','magus-smoke')['policy']==policy_before
                    entry.update(status='passed',actual_status='failed',unchanged_registration=True,native_exit=0,files={'update-native.log':hashlib.sha256(log).hexdigest()});print(key+': correctly rejected native false success',flush=True);continue
                if opts.selftest:
                    import hashlib
                    observation=run['output_validation'];report=observation.get('selftest');folder=Path(run['directory'])/'results';assert report and run['exit']['exit_code']==0,run.get('exit');assert report['sha256']==hashlib.sha256((folder/'MagusTestReport.html').read_bytes()).hexdigest();assert report==json.loads((folder/'selftest-results.json').read_bytes());assert len(run['validation']['available_suites'])==18
                    if key in ('test-one','test-pattern'):assert report['passed']==report['total']==(5 if key=='test-one' else 3) and report['verdict']=='passed'
                    elif key=='test-empty':assert report['total']==0 and report['verdict']=='empty' and report['native_counts']['testAll']==0
                    else:assert len({c['class_name'] for c in report['cases']})>=15 and report['total']>75,report
                    expected='succeeded' if report['verdict'] in ('passed','passed_with_skips') else 'failed';assert run['status']==expected
                    entry.update(status='passed',native_verdict=report['verdict'],actual_status=run['status'],files={v['name']:v['sha256'] for v in service.collect(run['id'],['MagusTestReport.html','selftest-results.json'])['artifacts']});assert len(entry['files'])==2;print(key,run['status'],report['verdict'],report['total'],flush=True);continue
                if run['status'] != 'succeeded' or run.get('output_validation', {}).get('status') != 'passed':
                    raise ValueError(run.get('error') or run.get('output_validation') or run.get('exit'))
                if opts.generate_pool:
                    entry['geometry']=compare(Path(run['directory'])/'results'/'gen.traj');entry['command']=run['command'];assert '--chunk-size' in run['command'] and '--formula-pool' in run['command']
                names = ['report.json'] if function in ('validate','doctor','explain-error') else [run['output_validation']['path']]
                if opts.isolated_update:
                    import hashlib,subprocess
                    proof=run['output_validation']['candidate'];assert proof['commit']==source['source_commit'] and not proof['registered'];candidate=Path(run['directory'])/'results/update-candidate';assert Path(proof['module']).resolve().is_relative_to(candidate)
                    clean={'HOME':str(candidate/'home'),'PATH':'/usr/bin:/bin','PYTHONDONTWRITEBYTECODE':'1','PYTHONUSERBASE':str(candidate/'user-site')};assert subprocess.check_output([proof['cli'],'--version'],env=clean,text=True).strip()==proof['version'];assert hashlib.sha256(Path(proof['extension']).read_bytes()).hexdigest()==proof['extension_sha256'];assert service.store.get('project','magus-smoke')['policy']==policy_before and service.store.list('environment')==env_before
                    assert subprocess.check_output([sys.executable,'-I','-B','-c','import magus;print(magus.__file__)'],text=True).strip()==str(repo/'magus/__init__.py');entry['unchanged_registration']=True;names=list(run['output_validation']['artifacts'])
                if opts.analysis_results:
                    from magus_analysis_acceptance import compare
                    checked=run['output_validation'];entry['analysis']=compare(Path(run['directory'])/'results',files,checked['generation_statistics'],parameters['generations'],parameters.get('excel',False));names=list(checked['artifacts'])
                if opts.getslab:
                    from magus_slab_acceptance import compare,without_buffer
                    native_slab=Path(run['directory'])/'results/slab.vasp';entry['geometry']=without_buffer(native_slab,pair) if key=='slab-no-buffer' else compare(native_slab,surface/'slab.vasp',10 if key=='slab-reference' else 14)
                    view=service.inspect('magus-smoke',env['id'],str(native_slab),'structure',0);assert view['positions']==read(native_slab).positions.tolist() and view['cell']==read(native_slab).cell.tolist()
                    for obs in run['output_validation']['consumed'].values():assert obs['sha256']==next(s['sha256'] for s in run['snapshots'] if s['name']==obs['name'])
                if opts.substrate:
                    from hashlib import sha256
                    root=Path(run['directory'])/'results';native=(root/'substrate-native.log').read_bytes();summary=json.loads((root/'substrate-symmetry.json').read_bytes())
                    assert summary==run['output_validation']['substrate_symmetry'] and summary['input']['sha256']==sha256(Path(files['Ref/layerslices.traj']).read_bytes()).hexdigest() and summary['native_log_sha256']==sha256(native).hexdigest()
                    assert summary['input']['frame_index']==2 and summary['space_group']['number']==(25 if key=='mine-original' else 47)
                    assert summary['input']['n_atoms']==(5 if key=='mine-original' else 1) and b'Projection along [001]' in native
                    names=['substrate-symmetry.json','substrate-native.log']
                if function in ('prepare','summary'):
                    names=list(run['output_validation']['artifacts'])
                if key=='search-train':
                    t=run['output_validation']['training'];entry['training']=t
                    assert t['rounds']==2 and t['trainer_sha256']==sha256(opts.trainer.read_bytes()).hexdigest() and t['model_sha256']!=model_sha
                    assert t['labeled_frames']>len(frames) and not t['independent_test_set']
                    names+=[t['model'],'mlFold/ML/loss.out','mlFold/ML/training-0001/receipt.json','mlFold/ML/training-0002/receipt.json','results/mlraw1.traj']
                if key.endswith('-nep'):
                    entry['models']=run['validation'].get('models',[])
                    stages=['NEP','ML'] if key=='search-ml-nep' else ['NEP']
                    if key=='search-ml-nep':
                        assert '--use-ml' in run['command'];names.append('results/mlraw1.traj')
                    if entry['models']!=[{'calculator':'nep-noselect','model':f'inputFold/{s}/nep.txt','sha256':model_sha} for s in stages]:
                        raise ValueError('The fixed-NEP receipt did not identify the supplied model')
                    if function=='search':names+=['log.txt','search-results.json','results/selection1.json']
                    if function=='calculate':
                        from ase.io import read
                        from pynep.calculate import NEP
                        import numpy as np
                        reference=read(inputs/'C.traj');reference.calc=NEP(str(model))
                        observed=read(Path(run['directory'])/'results/out.traj')
                        e=observed.info['energy'] if 'energy' in observed.info else observed.get_potential_energy()
                        f=observed.info['forces'] if 'forces' in observed.info else observed.get_forces()
                        np.testing.assert_allclose(e,reference.get_potential_energy(),rtol=1e-7,atol=1e-7)
                        np.testing.assert_allclose(f,reference.get_forces(),rtol=1e-6,atol=1e-6)
                if key=='search':
                    names += ['log.txt','search-results.json','results/selection1.json','host_guest_history.json']
                    history=json.loads((Path(run['directory'])/'results/host_guest_history.json').read_bytes())
                    entry['history_candidates']=len(history['candidates']); entry['unpaired_frames']=len(history['unpaired_frames'])
                    if not entry['history_candidates'] or entry['unpaired_frames']: raise ValueError('Incomplete host-guest history in the test search')
                collected = service.collect(run['id'], names)
                entry['files'] = {a['name']: a['sha256'] for a in collected['artifacts'] if a.get('sha256')}
                if set(names) != entry['files'].keys(): raise ValueError('Missing collected output')
                if opts.structure_ops:
                    import numpy as np
                    folder=Path(run['directory'])/'results';children=read(folder/run['output_validation']['path'],':')
                    if function=='mutate':
                        parent=read(folder/'structures.traj');assert len(children)==parameters['number']
                        for child in children:
                            assert child.get_chemical_symbols()==parent.get_chemical_symbols();disp=child.get_scaled_positions()-parent.get_scaled_positions();disp-=np.rint(disp)
                            if key=='mutate-chainslide':
                                ref=np.zeros((20,3));ref[16:,2]=.125;np.testing.assert_allclose(disp,ref,atol=1e-12);np.testing.assert_allclose(child.cell,parent.cell,atol=1e-12)
                                entry['guest_shift_A']=float((disp@parent.cell)[16:,2].mean())
                            else:assert child.info['origin']=='RattleMutation' and np.any(abs(disp)>1e-6)
                    else:
                        for child,(lo,hi) in zip(children,[(0,.5),(.5,1)],strict=True):
                            z=slab.get_scaled_positions()[:,2];slice_parent=slab[(z>lo)&(z<=hi)];np.testing.assert_allclose(child.positions,slice_parent.positions-lo*slab.cell[2],atol=1e-12);np.testing.assert_allclose(child.cell[2],slab.cell[2]*(hi-lo),atol=1e-12)
                        entry['atom_counts']=[len(c) for c in children]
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
