"""Verify each MAGUS queue template with the real CPU package and an in-process scheduler fixture. No SSH."""
import argparse
import json
import shutil
import sys
from pathlib import Path

worker = Path(__file__).resolve().parents[1]/'backend/worker'
sys.path[:0] = [str(worker),str(worker/'tests')]
from test_resource_tools import ResourceToolsTest
from studio_worker.infrastructure.util import atomic_json


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output',type=Path,help='New test record directory')
    parser.add_argument('--family',choices=('slurm','lsf'),default='slurm')
    parser.add_argument('--carbon-model',type=Path,help='Existing carbon NEP model; run both real fixed-NEP queue recipes')
    parser.add_argument('--only-nep-search',action='store_true',help='Test only the activated fixed NEP search and its independent results workflow')
    parser.add_argument('--independent-job',action='store_true',help='Use the desktop MAGUS job API, without a task graph')
    parser.add_argument('--trainer',type=Path,help='Run the isolated scheduler GPU training case using this real GPUMD nep binary')
    parser.add_argument('--structure-ops',action='store_true',help='Exercise only native mutation and slab slicing')
    parser.add_argument('--substrate',action='store_true',help='Run only setup and independent symmetry analysis')
    parser.add_argument('--getslab',action='store_true',help='Run only native slab assembly setup and an independent science job')
    parser.add_argument('--analysis-results',type=Path,help='Real raw1/raw2/good trajectories for native independent generation analysis')
    parser.add_argument('--selftest',action='store_true',help='Test the native reporter and an independently selected test suite')
    parser.add_argument('--restart',action='store_true',help='Interrupt a real search in the isolated scheduler and restart only the original allocation checkpoint')
    parser.add_argument('--generate-workers',type=Path,metavar='BWRAP',help='Test standalone native multiprocessing in one allocation with private shared memory')
    opts = parser.parse_args()
    if opts.restart and (opts.only_nep_search or opts.independent_job or opts.trainer):parser.error('--restart uses its own project and independent parent/child allocations')
    if opts.trainer and not (opts.carbon_model and opts.only_nep_search and opts.independent_job):parser.error('Training requires --carbon-model --only-nep-search --independent-job')
    if opts.independent_job and not opts.only_nep_search:parser.error('Select --only-nep-search for the independent search acceptance')
    if opts.only_nep_search and not opts.carbon_model:parser.error('--only-nep-search requires --carbon-model')
    opts.output.mkdir(parents=True,exist_ok=False)
    fixture = ResourceToolsTest()
    records=[]
    try:
        fixture.setUp()
        from test_cluster_roadmap import IsolatedSchedulerTransport
        from studio_worker.compute.ssh_service import scheduler_profile
        import magus
        from ase.build import bulk
        from ase.io import write
        svc=fixture.service
        fixture.scheduler=IsolatedSchedulerTransport(fixture.root,opts.family)
        if opts.trainer:
            # The fixture represents a scheduler that assigns device 0 to a one-GPU batch job.
            # The product never chooses a GPU ordinal here.
            fixture.scheduler.env['CUDA_VISIBLE_DEVICES']='0'
        scheduler_profile(svc,{'id':'magus-fixture','name':'MAGUS acceptance scheduler','scheduler':opts.family,'queue':'short',
            'environment':{'executables':{'python':sys.executable,**({'bwrap':str(opts.generate_workers.resolve(strict=True))} if opts.generate_workers else {}),**({'nep':str(opts.trainer.resolve())} if opts.trainer else {})}},'limits':{'cpus':2,'gpus':int(bool(opts.trainer)),'memory_mb':1024},
            'remote_root':str(fixture.root/'scheduler'),'read_roots':[str(fixture.root)]})
        project=svc.store.get('project','research');project['policy'].update(clusters=['magus-fixture'],max_seconds=100)
        svc.register_project(project)
        workfile=fixture.workspace/'workfile'
        write(workfile/'Al.traj', bulk('Al','fcc',a=4.05,cubic=True))
        shutil.copyfile(Path(magus.__file__).resolve().parents[1]/'examples/01--5-host-guest/POSCAR',workfile/'Li.vasp')
        recipes=fixture.call('list',fixture.source)['magus_recipes']
        recipes=[r for r in recipes if r['id'] not in ('magus-search-queue','magus-search-queue-ml-nep','magus-search-queue-train-nep','magus-search-pa','magus-search-pa-nep','magus-search-smfr','magus-search-smfr-nep','magus-calculate-qe','magus-calculate-qe-relax','magus-search-qe','magus-search-qe-train-nep','magus-search-qe-relax-train-nep','magus-calculate-tblite','magus-search-tblite','magus-calculate-xtb','magus-calculate-ani','magus-search-binary-emt','magus-generate-layer-pool','magus-generate-molecular-pool')]  # Separate parent/child scheduler acceptance.
        # Never invoke licensed software in the isolated open-source regression suite.
        # Its advertised interface is checked separately; it needs site-specific acceptance.
        assert {r['id'] for r in recipes if r['id'].endswith('-vasp')}=={'magus-calculate-vasp','magus-search-vasp'}
        recipes=[r for r in recipes if not r['id'].endswith('-vasp')]
        if opts.carbon_model:
            import yaml
            from hashlib import sha256
            model_hash=sha256(opts.carbon_model.read_bytes()).hexdigest()
            shutil.copyfile(opts.carbon_model,workfile/'nep.txt')
            write(workfile/'structures.traj',bulk('C','diamond',a=3.567,cubic=True))
            calc={'calculator':'nep-noselect','jobPrefix':'NEP','mode':'serial','relaxLattice':False,'maxStep':2}
            (workfile/'calculate-nep.yaml').write_text(yaml.safe_dump({'symbols':['C'],'formula':[8],'MainCalculator':calc}))
            (workfile/'search-nep.yaml').write_text(yaml.safe_dump({'symbols':['C'],'formula':[1],'min_n_atoms':4,'max_n_atoms':4,'spacegroup':[1],'volRatio':3,'dRatio':0.6,'initSize':4,'popSize':4,'numGen':1,'saveGood':1,'MainCalculator':calc}))
            shutil.copyfile(opts.carbon_model,workfile/'ml-nep.txt')
            ml={**yaml.safe_load((workfile/'search-nep.yaml').read_bytes()),'MLCalculator':{**calc,'jobPrefix':'ML'}}
            (workfile/'search-ml-nep.yaml').write_text(yaml.safe_dump(ml))
        else:
            recipes=[r for r in recipes if not r['id'].endswith('-nep')]
        if opts.trainer:
            from pynep.io import dump_nep
            from pynep.calculate import NEP
            frames=[]
            for delta in (.02,.05):
                a=bulk('C','diamond',a=3.567,cubic=True);a.positions[0,2]+=delta;a.calc=NEP(str(opts.carbon_model))
                a.info.update(energy=a.get_potential_energy(),forces=a.get_forces(),stress=a.get_stress());frames.append(a)
            dump_nep(str(workfile/'train.xyz'),frames)
            config=yaml.safe_load((workfile/'search-nep.yaml').read_bytes());config.update(poolSize=4,DFTScf=True,initNum=3,minNum=2,MLCalculator={'calculator':'nep','jobPrefix':'ML','mode':'serial','initTimes':1,'generation':100,'neuron':8,'cutoff':[4,3],'relaxLattice':False,'maxStep':2})
            (workfile/'search-train-nep.yaml').write_text(yaml.safe_dump(config));recipes=[r for r in recipes if r['id']=='magus-search-train-nep']
        else:recipes=[r for r in recipes if r['id']!='magus-search-train-nep' and (not opts.only_nep_search or r['id']=='magus-search-nep')]
        slab=bulk('Al','fcc',a=4.05,cubic=True);slab.positions+=.11*slab.cell[2];write(workfile/'slab.vasp',slab,direct=True,format='vasp')
        if opts.structure_ops:recipes=[r for r in recipes if r['id'] in ('magus-mutate','magus-tool-inputslab')]
        reference=Path(magus.__file__).resolve().parents[1]/'examples/06--2-SnO2_4x1_110/Ref/layerslices.traj'
        if any(r['id']=='magus-tool-mine-substrate' for r in recipes):shutil.copyfile(reference,workfile/'layerslices.traj')
        if opts.substrate:recipes=[r for r in recipes if r['id']=='magus-tool-mine-substrate']
        if opts.getslab:recipes=[r for r in recipes if r['id']=='magus-tool-getslab']
        if any(r['id']=='magus-tool-getslab' for r in recipes):
            for name in ('input.yaml','Ref/layerslices.traj','Ref/refslab.traj'):shutil.copyfile(reference.parents[1]/name,workfile/Path(name).name)
        if opts.analysis_results:
            from magus_analysis_acceptance import stage
            analyze_inputs=stage(opts.analysis_results,workfile);recipes=[r for r in recipes if r['id']=='magus-tool-analyze']
        else:recipes=[r for r in recipes if r['id']!='magus-tool-analyze']  # Requires existing labeled search outputs.
        recipes=[r for r in recipes if (r['id']=='magus-test')==opts.selftest]  # Reporter is an optional environment dependency.
        parallel={'magus-generate-workers','magus-generate-workers-pool'}
        recipes=[r for r in recipes if (r['id'] in parallel)==bool(opts.generate_workers)]
        if opts.restart:recipes=[r for r in recipes if r['id']==('magus-search-ml-nep' if opts.carbon_model else 'magus-search')]
        setups={}
        for recipe in recipes:
            row=fixture.call('plan',{**fixture.source,'route':'custom','manifest':recipe,'request_id':'test-'+recipe['id'],
                'project_id':'research','cluster_id':'magus-fixture','environment_id':'cluster:magus-fixture'})
            fixture.start(row); terminal=wait_for_test_allocation(fixture,row)
            setups[recipe['id']]=terminal
            entry={'id':recipe['id'],'status':terminal['status'],'test':terminal.get('test')};records.append(entry)
            run=svc.clusters.raw(terminal['test']['run_id']); folder=Path(run['remote_directory'])
            receipt=folder/'simulation/magus-receipt.json'
            if receipt.is_file(): entry['native']=json.loads(receipt.read_bytes())
            if entry['status']!='active':
                entry['message']=terminal.get('message')
                for filename in ('validation.stderr','console.log'):
                    if (folder/filename).is_file():entry[filename]=(folder/filename).read_text(errors='replace')[-2500:]
            atomic_json(opts.output/'queue.json',records);print(recipe['id'],entry['status'],flush=True)
        assert fixture.submission_count()==len(records)==(1 if opts.restart or opts.selftest or opts.analysis_results or opts.substrate or opts.getslab or opts.only_nep_search else 2 if opts.structure_ops or opts.generate_workers else 18 if opts.carbon_model else 15)
        if opts.carbon_model:
            for row in records:
                if row['id'].endswith('-nep'):
                    stages=['NEP','ML'] if row['id']=='magus-search-ml-nep' else ['NEP']
                    assert row.get('native',{}).get('models')==[{'calculator':'nep-noselect','model':f'inputFold/{s}/nep.txt','sha256':model_hash} for s in stages],row
                    if len(stages)>1:assert '--use-ml' in row['native']['argv'] and 'results/mlraw1.traj' in row['native']['output_validation']['artifacts']
        assert all(r['status']=='active' and r['native']['status']=='passed' for r in records), [x for x in records if x['status']!='active']
        if opts.generate_workers:
            from magus_pool_acceptance import verify_queue
            return verify_queue(fixture,opts.output,setups,opts.family)
        if opts.restart:
            from magus_queue_restart_acceptance import verify
            return verify(fixture,opts.output,terminal,opts.carbon_model)
        if opts.structure_ops:run_structure_jobs(fixture,opts.output,setups)
        if opts.substrate:run_substrate_job(fixture,opts.output,setups['magus-tool-mine-substrate'])
        if opts.getslab:run_getslab_job(fixture,opts.output,setups['magus-tool-getslab'],reference.parents[1]/'slab.vasp')
        if opts.analysis_results:run_analysis_job(fixture,opts.output,setups['magus-tool-analyze'],analyze_inputs)
        if opts.selftest:run_selftest_job(fixture,opts.output,setups['magus-test'])
        if not opts.selftest and not opts.analysis_results and not opts.only_nep_search and not opts.structure_ops and not opts.substrate and not opts.getslab:run_chain(fixture, opts.output, recipes)
        if opts.independent_job:run_independent(fixture,opts.output,model_hash,terminal)
        elif opts.carbon_model:run_nep_graph(fixture,opts.output,model_hash)
    finally:
        fixture.doCleanups()


def wait_for_test_allocation(fixture, row):
    """Run the spooled test script once, after the scheduler has assigned its job ID."""
    import time
    seen = set()
    deadline = time.monotonic() + 120
    while time.monotonic() < deadline:
        setup = fixture.call('status', fixture.ref(row))
        if setup['status'] in ('active', 'failed'):
            return setup
        phase = setup.get('test', {})
        if phase.get('status') in ('queued', 'running', 'unknown'):
            run = fixture.service.clusters.raw(phase['run_id'])
            job_id = run.get('job_id')
            if job_id and job_id not in seen:
                seen.add(job_id)
                fixture.scheduler.finish(job_id, Path(run['remote_directory']))
            fixture.service.clusters.poll(run['id'])
        time.sleep(.05)
    raise TimeoutError(f"No terminal queue test receipt for {row['id']}")


def run_chain(fixture, output, recipes):
    from studio_worker.workspace import resource_workspace
    from studio_worker.workspace.roadmap_execution import RoadmapExecutions
    svc=fixture.service; work=fixture.workspace/'workfile'
    owner={'provider':'codex','thread_id':'magus-fixture'}
    paths={}; steps=[]
    for fn in ('generate','calculate'):
        recipe=next(r for r in recipes if r['id']=='magus-'+fn)
        inputs=[]
        for key, initial in recipe['test']['inputs'].items():
            if key=='structures': rid='structures'
            else:
                rid=fn+'-'+key; source=work/(rid+'.yaml');source.write_text(initial['text']);paths[rid]=str(source)
            inputs.append({'port':key,'resource':rid})
        port='structures' if fn=='generate' else 'calculated'
        steps.append({'id':fn,'label':fn,'tool':'private.magus-'+fn,'inputs':inputs,'outputs':[{'port':port,'resource':port}]})
    graph={'schema_version':1,'inputs':list(paths),'outputs':['calculated'],'steps':steps,'resources':[
        *[{'id':key,'label':key,'field':'files.'+key,'basis':'user'} for key in paths],{'id':'structures','label':'Generated Al'},
        {'id':'calculated','label':'EMT energies and forces','basis':'user','requirements':['three frames'],
         'checks':[{'requirement':'three frames','fact':'frames','op':'eq','value':3}]}]}
    project=svc.store.get('project','research');project['policy']['engines']+=['private.magus-generate','private.magus-calculate'];svc.register_project(project)
    api=RoadmapExecutions(svc); plan={'task_id':'chain','revision':1,'name':'MAGUS chain','original_request':'Generate three Al structures and evaluate with EMT',
        'parameters':{'files':paths},'roadmap':graph,'target':{'project_id':'research','cluster_id':'magus-fixture','resources':{'cpus':1,'gpus':0,'memory_mb':512},'gpu':0,'max_seconds':90,'conversation':owner}}
    preview=api.preview(plan)
    workspace=resource_workspace.session(svc,{**fixture.source,'date':'2026-11-24',**owner},allocate=True)
    state=api.confirm({'plan':plan,'snapshot_sha256':preview['snapshot_sha256'],'workspace_receipt':workspace})
    query={'task_id':'chain','execution_id':state['id']};seen=set()
    for _ in range(10):
        api.advance(state['id']);state=api.status(query)
        if state['status']!='running':break
        for node in state['nodes'].values():
            job=node.get('job_id')
            if job and job not in seen:
                seen.add(job);run=svc.clusters.raw(node['run_id']);fixture.scheduler.finish(job,Path(run['remote_directory']));svc.clusters.poll(run['id'])
    atomic_json(output/'chain.json',state)
    assert state['status']=='passed' and len(seen)==2,state['nodes']
    consumed,=state['nodes']['calculate']['consumed']
    assert consumed['sha256']==state['artifacts']['structures']['sha256'] and consumed['producer']['run_id']==state['nodes']['generate']['run_id']
    print('MAGUS scheduler graph passed:',consumed['frames'],'frames,',consumed['sha256'])


def run_selftest_job(fixture,output,setup):
    import hashlib
    svc=fixture.service;key='magus-test';project=svc.store.get('project','research');assert not fixture.call('list',fixture.source)['magus_jobs']
    svc.register_project({'id':'diagnostics','name':'Software tests','policy':{**project['policy'],'engines':['private.'+key]}})
    choice,=fixture.call('list',fixture.source)['magus_jobs'];assert choice['recipe_id']==key
    before=fixture.submission_count();fields={k:choice[k] for k in ('project_id','cluster_id','environment_id','activation_id')}
    for selection in ('generator_*','no_such_suite'):
        params={'totest':selection};data={**fixture.source,**fields,'name':'Test '+selection,'request_id':'selftest-'+('pattern' if '*' in selection else 'empty'),'inputs':{},'parameters':params,'resources':{'cpus':1,'gpus':0,'memory_mb':512},'max_seconds':90}
        run=fixture.call('magus-job',data);rid=run['id'];assert rid!=setup['test']['run_id'] and rid==fixture.call('magus-job',data)['id']
        def act(action,**kw):return fixture.call('magus-job-action',{**fixture.source,'run_id':rid,'action':action,**kw})
        submitted=act('submit');job=submitted['job_id'];assert job==act('submit')['job_id'];fixture.scheduler.finish(job,Path(run['remote_directory']));ended=act('status');collection=act('collect');assets={a['name']:a for a in collection['files']}
        name='simulation/selftest-results.json';preview=act('result',name=name);summary=json.loads(preview['text']);native=assets['simulation/MagusTestReport.html'];receipt=json.loads(act('result',name='simulation/magus-receipt.json')['text']);assert receipt['native_exit_code']==0 and receipt['output_validation']['selftest']==summary
        assert native['sha256']==summary['sha256']==hashlib.sha256(Path(native['path']).read_bytes()).hexdigest();assert summary['selection']==selection
        if '*' in selection:assert summary['total']==summary['passed']==3 and ended['status']=='succeeded'
        else:assert summary['total']==0 and summary['verdict']=='empty' and ended['status']=='failed'
        atomic_json(output/('independent.json' if '*' in selection else 'empty.json'),{'choice':choice,'recipe':setup['manifest'],'draft':run,'submitted':submitted,'ended':ended,'parameters':params,'collection':{k:collection[k] for k in ('files','run','manifest')},'previews':{name:preview},'summary':summary});print(key,job,selection,summary['verdict'],flush=True)
    assert fixture.submission_count()==before+2


def run_analysis_job(fixture,output,setup,files):
    from magus_analysis_acceptance import compare
    from hashlib import sha256
    svc=fixture.service;key='magus-tool-analyze';project=svc.store.get('project','research');assert not fixture.call('list',fixture.source)['magus_jobs']
    svc.register_project({'id':'analysis','name':'Generation analysis','policy':{**project['policy'],'engines':['private.'+key]}})
    choice,=fixture.call('list',fixture.source)['magus_jobs'];assert choice['recipe_id']==key
    inputs={Path(name).stem:path for name,path in files.items()};params={'generations':2,'plot':True,'excel':True,'labels':'random'}
    data={**fixture.source,**{k:choice[k] for k in ('project_id','cluster_id','environment_id','activation_id')},'request_id':'dual-analysis','name':'Analyze both generations','inputs':inputs,'parameters':params,'resources':{'cpus':1,'gpus':0,'memory_mb':512},'max_seconds':90}
    before=fixture.submission_count()
    for bad in ({**inputs,'raw3':inputs['raw2']},{'raw2':inputs['raw2'],'good':inputs['good']},{**inputs,'raw2':str(fixture.root/'worker'/'secrets')}):
        try:fixture.call('magus-job',{**data,'inputs':bad})
        except (PermissionError,ValueError):pass
        else:raise AssertionError('Analysis accepted an unbound generation')
    run=fixture.call('magus-job',data);rid=run['id'];assert rid!=setup['test']['run_id'] and rid==fixture.call('magus-job',data)['id']
    def act(action,**extra):return fixture.call('magus-job-action',{**fixture.source,'run_id':rid,'action':action,**extra})
    submitted=act('submit');job=submitted['job_id'];assert job==act('submit')['job_id'];fixture.scheduler.finish(job,Path(run['remote_directory']))
    ended=act('status');assert ended['status']=='succeeded',ended;collection=act('collect');previews={}
    for name in ('generation-native.txt','generation-statistics.json','generation-statistics.xlsx','generation-statistics.svg','magus-receipt.json'):
        full='simulation/'+name;asset=next(a for a in collection['files'] if a['name']==full);shutil.copyfile(asset['path'],output/name);assert sha256((output/name).read_bytes()).hexdigest()==asset['sha256'];previews[full]=act('result',name=full)
    report=json.loads((output/'generation-statistics.json').read_bytes());comparison=compare(output,files,report,2,True);assert report==json.loads((output/'magus-receipt.json').read_bytes())['output_validation']['generation_statistics'];assert {s['name']:s['sha256'] for s in run['snapshots']}=={s['name']:s['sha256'] for s in report['inputs'].values()};assert fixture.submission_count()==before+1
    atomic_json(output/'independent.json',{'choice':choice,'recipe':setup['manifest'],'draft':run,'submitted':submitted,'ended':ended,'parameters':params,'collection':{k:collection[k] for k in ('files','run','manifest')},'previews':previews,'comparison':comparison,'science_submissions':1});print(key,comparison,flush=True)


def run_getslab_job(fixture,output,setup,reference):
    from magus_slab_acceptance import compare
    import yaml,numpy as np
    from ase.io import read
    svc=fixture.service;work=fixture.workspace/'workfile';key='magus-tool-getslab';project=svc.store.get('project','research')
    assert not fixture.call('list',fixture.source)['magus_jobs']
    svc.register_project({'id':'slab','name':'Assemble surface','policy':{**project['policy'],'engines':['private.'+key]}})
    choice,=fixture.call('list',fixture.source)['magus_jobs'];assert choice['recipe_id']==key
    cfg=yaml.safe_load((work/'input.yaml').read_bytes());cfg['vacuum_thickness']=14;changed=work/'science-surface.yaml';changed.write_text(yaml.safe_dump(cfg))
    data={**fixture.source,**{k:choice[k] for k in ('project_id','cluster_id','environment_id','activation_id')},'request_id':'science-assembly','name':'Surface 14 A','inputs':{'config':str(changed),'layers':str(work/'layerslices.traj'),'reference':str(work/'refslab.traj')},'parameters':{},'resources':{'cpus':1,'gpus':0,'memory_mb':512},'max_seconds':90}
    before=fixture.submission_count();run=fixture.call('magus-job',data);rid=run['id'];assert rid!=setup['test']['run_id'] and rid==fixture.call('magus-job',data)['id']
    def act(action,**extra):return fixture.call('magus-job-action',{**fixture.source,'run_id':rid,'action':action,**extra})
    submitted=act('submit');job=submitted['job_id'];assert job==act('submit')['job_id'];fixture.scheduler.finish(job,Path(run['remote_directory']))
    ended=act('status');assert ended['status']=='succeeded',ended;collection=act('collect');name='simulation/slab.vasp'
    asset=next(a for a in collection['files'] if a['name']==name);dest=output/'slab.vasp';shutil.copyfile(asset['path'],dest);comparison=compare(dest,reference,14)
    observed=act('result',name=name,frame=0);assert observed['sha256']==comparison['slab_sha256']==asset['sha256'] and not observed['models'] and 'energy_eV' not in observed['structure']
    masks=observed['structure']['fixed_scaled_axes'];assert [i for i,bits in enumerate(masks) if all(bits)]==comparison['fixed_atoms'] and not any(any(bits) and not all(bits) for bits in masks)
    np.testing.assert_array_equal(observed['structure']['positions'],read(dest).positions);np.testing.assert_array_equal(observed['structure']['cell'],read(dest).cell)
    receipt=json.loads(act('result',name='simulation/magus-receipt.json')['text']);assert {s['name']:s['sha256'] for s in receipt['output_validation']['consumed'].values()}=={s['name']:s['sha256'] for s in run['snapshots']}
    assert fixture.submission_count()==before+1
    atomic_json(output/'independent.json',{'choice':choice,'recipe':setup['manifest'],'draft':run,'submitted':submitted,'ended':ended,'parameters':{},'collection':{k:collection[k] for k in ('files','run','manifest')},'observations':[observed],'geometry':comparison,'science_submissions':1});print(key,comparison,flush=True)


def run_substrate_job(fixture,output,setup):
    from hashlib import sha256
    from ase.io import read,write
    svc=fixture.service;work=fixture.workspace/'workfile';project=svc.store.get('project','research')
    key='magus-tool-mine-substrate';svc.register_project({'id':'substrate','name':'Surface symmetry','policy':{**project['policy'],'engines':['private.'+key]}})
    choice,=fixture.call('list',fixture.source)['magus_jobs'];assert choice['recipe_id']==key
    layers=read(work/'layerslices.traj',':');selected=work/'selected-layers.traj';write(selected,[layers[0],layers[2],layers[1]])
    fields={k:choice[k] for k in ('project_id','cluster_id','environment_id','activation_id')};before=fixture.submission_count()
    data={**fixture.source,**fields,'request_id':'science-substrate','name':'Final frame symmetry','inputs':{'layers':str(selected)},'parameters':{},'resources':{'cpus':1,'gpus':0,'memory_mb':512},'max_seconds':90}
    run=fixture.call('magus-job',data);rid=run['id'];assert rid!=setup['test']['run_id'] and rid==fixture.call('magus-job',data)['id']
    def act(action,**extra):return fixture.call('magus-job-action',{**fixture.source,'run_id':rid,'action':action,**extra})
    submitted=act('submit');job=submitted['job_id'];assert job==act('submit')['job_id'];fixture.scheduler.finish(job,Path(run['remote_directory']))
    ended=act('status');assert ended['status']=='succeeded',ended;collection=act('collect');previews={}
    for name in ('substrate-native.log','substrate-symmetry.json','magus-receipt.json'):
        full='simulation/'+name;preview=act('result',name=full);previews[full]=preview
        asset=next(a for a in collection['files'] if a['name']==full);saved=output/name;shutil.copyfile(asset['path'],saved);assert preview['sha256']==asset['sha256']==sha256(saved.read_bytes()).hexdigest()
    report=json.loads((output/'substrate-symmetry.json').read_bytes());native=json.loads((output/'magus-receipt.json').read_bytes());assert native['output_validation']['substrate_symmetry']==report
    assert report['space_group']=={'number':47,'symbol':'Pmmm'} and report['input']['frame_index']==2 and report['input']['formula']=='O' and report['input']['n_atoms']==1
    assert report['native_log_sha256']==previews['simulation/substrate-native.log']['sha256'] and report['input']['sha256']==sha256(selected.read_bytes()).hexdigest()==run['snapshots'][0]['sha256']
    assert fixture.submission_count()==before+1 and not any(a['name'].endswith('magus-frames.jsonl') for a in collection['files'])
    atomic_json(output/'independent.json',{'scope':'Real native analysis; simulated scheduler','choice':choice,'recipe':setup['manifest'],'draft':run,'submitted':submitted,'ended':ended,'collection':{k:collection[k] for k in ('files','run','manifest')},'previews':previews,'report':report,'science_submissions':1});print(key,'independent:',report['space_group'],flush=True)


def run_structure_jobs(fixture,output,setups):
    from ase.io import read,write
    from ase.build import bulk
    import numpy as np
    svc=fixture.service;work=fixture.workspace/'workfile';project=svc.store.get('project','research')
    svc.register_project({'id':'struct','name':'Structure operations','policy':{**project['policy'],'engines':['private.'+key for key in setups]}})
    choices=fixture.call('list',fixture.source)['magus_jobs'];assert len(choices)==2
    slab=bulk('Al','fcc',a=4.05,cubic=True);slab.positions+=.11*slab.cell[2];slab=slab.repeat((1,1,2));write(work/'custom-slab.vasp',slab,format='vasp',direct=True)
    (work/'mutate.yaml').write_text('symbols: [Al]\nformula: [1]\nmin_n_atoms: 4\nmax_n_atoms: 4\nspacegroup: [1]\nvolRatio: 3\ndRatio: 0.6\n')
    for choice in choices:
        key=choice['recipe_id'];is_slice=key=='magus-tool-inputslab';setup=setups[key];before=fixture.submission_count()
        params={'slices':'0,0.25,0.75,1'} if is_slice else {'operators':'rattle','number':3}
        inputs={'slab':str(work/'custom-slab.vasp')} if is_slice else {'structures':str(work/'Al.traj'),'config':str(work/'mutate.yaml')}
        data={**fixture.source,**{k:choice[k] for k in ('project_id','cluster_id','environment_id','activation_id')},'request_id':'science-'+key,'name':'Independent '+key,'resources':{'cpus':1,'memory_mb':512,'gpus':0},'max_seconds':90,'parameters':params,'inputs':inputs}
        bad={'slices':'0,0.8,0.5'} if is_slice else {'operators':'not-registered','number':3}
        try:fixture.call('magus-job',{**data,'parameters':bad})
        except ValueError:pass
        else:raise AssertionError('Invalid structure parameters passed draft review')
        run=fixture.call('magus-job',data);rid=run['id'];assert rid!=setup['test']['run_id'] and run['status']=='draft'
        def act(action,**extra):return fixture.call('magus-job-action',{**fixture.source,'run_id':rid,'action':action,**extra})
        submitted=act('submit');assert submitted['job_id']==act('submit')['job_id'];fixture.scheduler.finish(submitted['job_id'],Path(run['remote_directory']))
        ended=act('status');assert ended['status']=='succeeded',ended;collection=act('collect')
        name='simulation/'+('Ref/layerslices.traj' if is_slice else 'offspring.traj');asset=next(a for a in collection['files'] if a['name']==name)
        dest=output/(key+'.traj');shutil.copyfile(asset['path'],dest);from hashlib import sha256
        assert sha256(dest.read_bytes()).hexdigest()==asset['sha256'];children=read(dest,':');assert len(children)==3
        observations=[];bounds=[0,.25,.75,1];z=slab.get_scaled_positions()[:,2]
        for i,atoms in enumerate(children):
            v=act('result',name=name,frame=i);geometry=v['structure'];assert v['sha256']==asset['sha256'] and not v['models'] and 'energy_eV' not in geometry
            np.testing.assert_array_equal(geometry['positions'],atoms.positions);np.testing.assert_array_equal(geometry['cell'],atoms.cell);observations.append(v)
            if is_slice:
                lo,hi=bounds[i:i+2];source=slab[(z>lo)&(z<=hi)];np.testing.assert_allclose(atoms.positions,source.positions-lo*slab.cell[2],atol=1e-12);np.testing.assert_allclose(atoms.cell[2],slab.cell[2]*(hi-lo),atol=1e-12)
            else:assert len(atoms)==4 and atoms.info['origin']=='RattleMutation'
        record={'scope':'Real science in simulated queue; project distinct from setup','choice':choice,'recipe':setup['manifest'],'draft':run,'submitted':submitted,'ended':ended,'parameters':params,'collection':{k:collection[k] for k in ('files','run','manifest')},'observations':observations,'saved_sha256':asset['sha256']}
        assert fixture.submission_count()==before+1;atomic_json(output/(key+'.json'),record);print(key,'independent: verified',len(children),'frames',flush=True)


def run_independent(fixture,output,model_hash,setup):
    from ase.io import read
    svc=fixture.service;work=fixture.workspace/'workfile';engine='private.'+setup['manifest']['id'];training=engine=='private.magus-search-train-nep'
    project=svc.store.get('project','research');assert not fixture.call('list',fixture.source)['magus_jobs']
    # A science project without installation.check uses the tested target, not its test project's grant.
    sci=svc.register_project({'id':'science','name':'Independent science','policy':{**project['policy'],'engines':[engine]}})
    option,=fixture.call('list',fixture.source)['magus_jobs'];assert option['activation_id']==setup['activation_id'] and option['project_id']=='science'
    selected=work/'selected-carbon.nep';shutil.copyfile(work/'nep.txt',selected)
    data={**fixture.source,**{k:option[k] for k in ('project_id','cluster_id','environment_id','activation_id')},'request_id':'science-search-01','name':'Independent carbon search','resources':{'cpus':1,'memory_mb':512,'gpus':0},'max_seconds':90,'parameters':{},'inputs':{'config':str(work/'search-nep.yaml'),'model-NEP-nep':str(selected)}}
    if training:
        data['resources']['gpus']=1;data['inputs'].update({'config':str(work/'search-train-nep.yaml'),'train-ML-xyz':str(work/'train.xyz')})
        assert setup['magus_trainer']==option['magus_trainer'] and option['required_gpus']==1
        for n in (0,2):
            try:fixture.call('magus-job',{**data,'resources':{**data['resources'],'gpus':n}})
            except ValueError:pass
            else:raise AssertionError('Invalid training allocation')
    before=fixture.submission_count()
    for invalid in ({**data,'project_id':'research'},{**data,'inputs':{**data['inputs'],'model-NEP-nep':str(fixture.root/'worker'/'secrets')}},{**data,'environment_id':'other'}):
        try:fixture.call('magus-job',invalid)
        except (ValueError,PermissionError):pass
        else:raise AssertionError('Unauthorized draft')
    run=fixture.call('magus-job',data);rid=run['id'];assert run['status']=='draft' and rid!=setup['test']['run_id']
    assert fixture.call('magus-job',data)['id']==rid and fixture.submission_count()==before
    assert [a['sha256'] for a in run['snapshots'] if a['source']==str(selected)]==[model_hash]
    assert not any(s.startswith(('#SBATCH --time=','#BSUB -W ')) for s in run['script'].splitlines())
    def act(action,**extra):return fixture.call('magus-job-action',{**fixture.source,'run_id':rid,'action':action,**extra})
    assert act('read')['status']=='draft'
    other=fixture.root/'other-input-root';other.mkdir()
    svc.register_project({**sci,'policy':{**sci['policy'],'input_roots':[str(other)]}})
    try:act('submit')
    except (ValueError,PermissionError):pass
    else:raise AssertionError('Revoked input root allowed submission')
    svc.register_project({**svc.store.get('project',sci['id']),'policy':sci['policy']});submitted=act('submit');job=submitted['job_id'];assert job and act('submit')['job_id']==job
    folder=Path(run['remote_directory']);fixture.scheduler.finish(job,folder);ended=act('status');assert ended['status']=='succeeded',ended
    try:act('cancel')
    except ValueError:pass
    else:raise AssertionError('Terminal job accepted cancellation')
    collection=act('collect');name='simulation/final-generation.traj';asset=next(a for a in collection['files'] if a['name']==name)
    training_info={}
    if training:
        from hashlib import sha256
        files={f['name']:f for f in collection['files']};summary=json.loads(act('result',name='simulation/training-summary.json')['text'])
        native=json.loads(act('result',name='simulation/magus-receipt.json')['text'])
        assert not collection.get('magus_training_error'),collection.get('magus_training_error')
        model_asset=files['simulation/'+summary['model']]
        assert collection['magus_training']=={**summary,'asset_id':model_asset['id'],'path':model_asset['path']}
        # Keep the actual collected files after the ephemeral scheduler fixture closes.
        evidence=output/'trained';evidence.mkdir()
        for artifact_name in ('nep.txt','train.xyz','loss.out'):
            a=files['simulation/mlFold/ML/'+artifact_name];saved=evidence/artifact_name;shutil.copyfile(a['path'],saved)
            assert sha256(saved.read_bytes()).hexdigest()==a['sha256']
        from pynep.calculate import NEP
        from ase.build import bulk
        import numpy as np
        probe=bulk('C','diamond',a=3.567,cubic=True);probe.calc=NEP(str(evidence/'nep.txt'))
        energy=probe.get_potential_energy();forces=probe.get_forces();assert np.isfinite(energy) and forces.shape==(8,3) and np.isfinite(forces).all()
        assert summary['scheduler_gpu']=='0' and summary['rounds']==2 and summary['labeled_frames']>summary['initial_dataset']['frames']==2
        assert summary['trainer_sha256']==setup['magus_trainer']['sha256'] and summary['stage']=='ML'
        assert files['simulation/'+summary['model']]['sha256']==summary['model_sha256']==native['output_validation']['training']['model_sha256']!=model_hash
        assert summary['model_sha256']!=setup['test']['outputs']['model']['sha256']
        for i in range(1,summary['rounds']+1):
            p=folder/'simulation/mlFold/ML'/f'training-{i:04d}'/'receipt.json';r=json.loads(p.read_bytes());assert r['cuda_visible_devices']=='0' and r['exit_code']==0
            assert r['inputs']['train.xyz']==r['inputs']['test.xyz']
            assert sha256(p.read_bytes()).hexdigest()==native['output_validation']['artifacts'][p.relative_to(folder/'simulation').as_posix()]['sha256']
        assert ('#SBATCH --gres=gpu:1' if option['scheduler']=='slurm' else '#BSUB -gpu "num=1"') in run['script'];training_info={'training':summary,'saved_model_probe':{'source':'trained/nep.txt','sha256':model_asset['sha256'],'structure':'C8 diamond, 3.567 angstrom','energy_eV':float(energy),'forces_eV_A':forces.tolist(),'scope':'serialized model reload; finite labels only'}}
    frames=read(asset['path'],':');assert len(frames)>0;observations=[]
    import numpy as np
    for i,atoms in enumerate(frames):
        value=act('result',name=name,frame=i);structure=value['structure'];assert value['sha256']==asset['sha256'] and [m['sha256'] for m in value['models']]==[model_hash]
        np.testing.assert_array_equal(structure['positions'],atoms.positions);np.testing.assert_array_equal(structure['cell'],atoms.cell)
        assert structure['energy_eV']==atoms.info['energy'];np.testing.assert_allclose(structure['max_force_eV_A'],np.linalg.norm(atoms.info['forces'],axis=1).max(),rtol=1e-12);observations.append(value)
    assert any(r['id']==rid for r in fixture.call('list',fixture.source)['magus_recent']) and fixture.submission_count()==before+1
    atomic_json(output/'independent-job.json',{'scope':'Real MAGUS; isolated scheduler and SSH service fixture','choice':option,'draft':run,'submitted':submitted,'ended':ended,**training_info,'collection':{k:collection[k] for k in ('run','manifest','files','magus_training') if k in collection},'observations':observations,'science_submissions':1})
    print('Independent MAGUS run:',len(frames),'verified final frames; one scientific submission')


def run_nep_graph(fixture,output,model_hash):
    """Exercise a separate scientific run after setup, with a different user model source path."""
    from studio_worker.workspace import resource_workspace
    from studio_worker.workspace.roadmap_execution import RoadmapExecutions
    svc=fixture.service;work=fixture.workspace/'workfile'; owner={'provider':'codex','thread_id':'nep-graph'}
    model=work/'user-supplied-carbon.nep';shutil.copyfile(work/'nep.txt',model)
    fn='private.magus-search-nep'
    project=svc.store.get('project','research');project['policy']['engines'].append(fn);svc.register_project(project)
    graph={'schema_version':1,'inputs':['config','model'],'outputs':['frames'],'resources':[
        {'id':'config','label':'Native search configuration','field':'files.config','basis':'user'},
        {'id':'model','label':'Selected potential','field':'files.model','basis':'user'},
        {'id':'frames','label':'Final relaxed structures','basis':'user','requirements':['final population exists'],
         'checks':[{'requirement':'final population exists','fact':'frames','op':'ge','value':1}]}],
        'steps':[{'id':'search','label':'Native fixed NEP search','tool':fn,'inputs':[{'port':'config','resource':'config'},
        {'port':'model-NEP-nep','resource':'model'}],'outputs':[{'port':'structures','resource':'frames'}]}]}
    plan={'task_id':'nep-search','revision':1,'name':'NEP search','original_request':'Search using the selected potential and collect actual final structures',
          'parameters':{'files':{'config':str(work/'search-nep.yaml'),'model':str(model)}},'roadmap':graph,
          'target':{'project_id':'research','cluster_id':'magus-fixture','resources':{'cpus':1,'gpus':0,'memory_mb':512},'gpu':0,'max_seconds':90,'conversation':owner}}
    api=RoadmapExecutions(svc);preview=api.preview(plan)
    workspace=resource_workspace.session(svc,{**fixture.source,'date':'2026-11-27',**owner},allocate=True)
    state=api.confirm({'plan':plan,'snapshot_sha256':preview['snapshot_sha256'],'workspace_receipt':workspace});seen=set()
    for _ in range(8):
        api.advance(state['id']);state=api.status({'task_id':'nep-search','execution_id':state['id']})
        if state['status']!='running':break
        node=state['nodes']['search'];job=node.get('job_id')
        if job and job not in seen:
            seen.add(job);run=svc.clusters.raw(node['run_id']);folder=Path(run['remote_directory'])/'simulation'
            fixture.scheduler.finish(job,folder.parent);svc.clusters.poll(run['id'])
    atomic_json(output/'nep-search-graph.json',state)
    assert state['status']=='passed' and len(seen)==1,state['nodes']
    receipt=json.loads((folder/'magus-receipt.json').read_bytes());asset=state['artifacts']['frames']
    assert receipt['models'][0]['sha256']==model_hash
    assert asset['sha256']==receipt['output_validation']['artifacts']['final-generation.traj']['sha256']
    from ase.io import read
    frames=read(asset['path'],index=':');assert len(frames)==asset['facts']['frames']>0
    from studio_worker.transport.routes import dispatch
    import numpy as np
    run_id=state['nodes']['search']['run_id']; name='simulation/final-generation.traj'; before=fixture.submission_count()
    collection=dispatch(svc,'POST','/api/cluster/collect',{'run_id':run_id},admin=True)
    selected=next(a for a in collection['files'] if a['name']==name);assert selected['sha256']==asset['sha256']
    observations=[]
    for index,atoms in enumerate(frames):
        response=dispatch(svc,'POST','/api/cluster/result',{'run_id':run_id,'name':name,'frame':index},admin=True)
        assert [m['sha256'] for m in response['models']]==[model_hash]
        frame=response['structure'];assert response['sha256']==selected['sha256'] and frame['frames']==len(frames) and frame['frame']==index
        assert frame['symbols']==atoms.get_chemical_symbols();np.testing.assert_array_equal(frame['positions'],atoms.positions)
        np.testing.assert_array_equal(frame['cell'],atoms.cell);assert frame['energy_eV']==(atoms.info['energy'] if 'energy' in atoms.info else atoms.get_potential_energy())
        f=atoms.info['forces'] if 'forces' in atoms.info else atoms.get_forces();np.testing.assert_allclose(frame['max_force_eV_A'],np.linalg.norm(f,axis=1).max(),rtol=1e-12)
        observations.append(response)
    assert fixture.submission_count()==before
    atomic_json(output/'frame-inspection.json',{'collection':{k:collection[k] for k in ('run','manifest','files')},'observations':observations})
    print('Independent fixed NEP graph and frame inspection:',len(frames),'frames,',asset['sha256'])


if __name__=='__main__': main()
