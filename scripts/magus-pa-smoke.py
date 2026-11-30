"""Two native PaMagus generations via the independent local or queue Worker API."""
import argparse
import json
from pathlib import Path
import shutil
import sys
import time

worker=Path(__file__).resolve().parents[1]/'backend/worker';sys.path[:0]=[str(worker),str(worker/'tests')]
from studio_worker.infrastructure.util import atomic_json


def files(work,model):
    import yaml
    cfg={'symbols':['C' if model else 'Al'],'formula':[1],'spacegroup':[1],'min_n_atoms':4,'max_n_atoms':4,'minVolume':24 if model else 55,'maxVolume':32 if model else 78,'volRatio':3,'dRatio':.82,'initSize':8,'popSize':8,'numGen':2,'saveGood':2,'randRatio':.5,'rand_ratio':.5,'num_para_generator':2,'num_para_calc':2,'kill_time':30,'MainCalculator':{'calculator':'nep-noselect' if model else 'emt','jobPrefix':'NEP' if model else 'EMT','mode':'serial','maxStep':2,'relaxLattice':False}}
    fn='search-pa-nep' if model else 'search-pa';(work/'science.yaml').write_text(yaml.safe_dump(cfg));(work/(fn+'.yaml')).write_text(yaml.safe_dump({**cfg,'numGen':1,'initSize':4,'popSize':4}));inputs={'config':str(work/'science.yaml')}
    if model:shutil.copyfile(model,work/'nep.txt');inputs['model-NEP-nep']=str(work/'nep.txt')
    else:(work/'emt.yaml').write_text('{}\n');inputs['template-EMT-emt']=str(work/'emt.yaml')
    return fn,inputs


def science(root,model):
    import numpy as np
    from ase.io import read
    from ase.calculators.emt import EMT
    from pynep.calculate import NEP
    expected=NEP(str(model)) if model else EMT();report=json.loads((root/'parallel-search.json').read_bytes());rows=[]
    for g,r in enumerate(report['generations'],1):
        initial=read(root/f'results/init{g}.traj',':');raw=read(root/f'results/raw{g}.traj',':');final=read(root/f'results/gen{g}.traj',':');assert len(raw)==len(initial)==8 and len(final)==r['selected'] and r['index']==g
        assert all(len(r[key]['pids'])==2 and sum(v['returned'] for v in r[key]['slots'])==8 and r[key]['saved']==8 for key in ('generation','relaxation'))
        assert not set(r['generation']['pids'])&set(r['relaxation']['pids']);errors=[]
        for a in raw+final:
            assert a.get_chemical_symbols()==['C' if model else 'Al']*4;e,f=a.info['energy'],a.info['forces'];a.calc=expected;errors.append((abs(e-a.get_potential_energy()),float(np.max(np.abs(f-a.get_forces())))))
        de,df=np.max(errors,axis=0);assert de<1e-6 and df<1e-5;rows.append({'index':g,'initial':len(initial),'raw':len(raw),'selected':len(final),'max_energy_error_eV':float(de),'max_force_error_eV_A':float(df),'origins':[a.info.get('origin') for a in initial]})
    assert len(rows)==2 and rows[1]['origins'].count('random')>=4 and any(v!='random' for v in rows[1]['origins']),rows
    return {'processes':report,'numerics':rows}


def queue(opts):
    from test_resource_tools import ResourceToolsTest
    from test_cluster_roadmap import IsolatedSchedulerTransport
    from studio_worker.compute.ssh_service import scheduler_profile
    f=ResourceToolsTest();f.setUp();opts.output.mkdir(parents=True,exist_ok=False);s=IsolatedSchedulerTransport(f.root,opts.family);f.scheduler=s
    try:
        svc=f.service;cl=svc.clusters;work=f.workspace/'workfile';fn,inputs=files(work,opts.model);key='magus-'+fn
        scheduler_profile(svc,{'id':'pa','name':'Isolated PaMagus','scheduler':opts.family,'queue':'short','environment':{'executables':{'python':sys.executable,'bwrap':str(opts.bwrap.resolve(strict=True))}},'limits':{'cpus':2,'gpus':0,'memory_mb':2048},'remote_root':str(f.root/'runs'),'read_roots':[str(f.root)]})
        p=svc.store.get('project','research');p['policy'].update(clusters=['pa'],max_seconds=120);svc.register_project(p);recipe=next(r for r in f.call('list',f.source)['magus_recipes'] if r['id']==key)
        setup=f.call('plan',{**f.source,'request_id':'review-pa','route':'custom','manifest':recipe,'project_id':'research','cluster_id':'pa','environment_id':'cluster:pa'});f.start(setup)
        from runpy import run_path
        done=run_path(str(Path(__file__).with_name('magus-queue-smoke.py')))['wait_for_test_allocation'](f,setup);assert done['status']=='active',done.get('message')
        svc.register_project({'id':'pa-science','name':'PaMagus study','policy':{**p['policy'],'engines':['private.'+key]}});choice,=f.call('list',f.source)['magus_jobs'];params={'num_para_generator':2,'num_para_calc':2}
        spec={**f.source,**{k:choice[k] for k in ('activation_id','project_id','environment_id','cluster_id')},'name':'Two-generation PaMagus search','request_id':'run-pa-science','resources':{'cpus':2,'gpus':0,'memory_mb':512},'parameters':params,'inputs':inputs,'max_seconds':90}
        try:f.call('magus-job',{**spec,'resources':{**spec['resources'],'cpus':1}})
        except ValueError as exc:assert 'process counts within' in str(exc),exc
        else:raise AssertionError('PaMagus oversubscribed its allocation')
        draft=f.call('magus-job',spec);act=lambda action,**kw:f.call('magus-job-action',{**f.source,'run_id':draft['id'],'action':action,**kw});submitted=act('submit');assert act('submit')['job_id']==submitted['job_id'];folder=Path(draft['remote_directory']);s.finish(submitted['job_id'],folder);ended=act('status');assert ended['status']=='succeeded';collection=act('collect');preview=act('result',name='simulation/parallel-search.json');obs=act('result',name='simulation/final-generation.traj',frame=0)
        verified=science(folder/'simulation',opts.model);assert json.loads(preview['text'])==verified['processes'];assert f.submission_count()==2 and not any(x.startswith(('#SBATCH --time=','#BSUB -W ')) for x in draft['script'].splitlines());assert obs['structure']['n_atoms']==4
        atomic_json(opts.output/'report.json',{'status':'passed','scope':'Real native CPU science via isolated scheduler and Worker; not production SSH',**verified,'choice':choice,'recipe':recipe,'draft':draft,'submitted':submitted,'ended':ended,'collection':{k:collection[k] for k in ('files','manifest','run')},'observations':[obs],'previews':{preview['name']:preview},'science_submissions':1});print('PaMagus',submitted['job_id'],verified['numerics'])
    finally:
        for r in f.service.store.list('cluster-run'):
            d=Path(r['remote_directory']);dest=opts.output/r['id'];dest.mkdir();atomic_json(dest/'run.json',r)
            for n in ('console.log','validation.stderr','simulation'):
                if (d/n).is_dir():shutil.copytree(d/n,dest/n)
                elif (d/n).is_file():shutil.copyfile(d/n,dest/n)
        f.doCleanups()


def local(opts):
    from studio_worker.compute.service import Service
    from studio_worker.transport.routes import dispatch
    out=opts.output.resolve();out.mkdir(parents=True,exist_ok=False);work=out/'inputs';work.mkdir();fn,inputs=files(work,opts.model);svc=Service(out/'worker',schedule=False)
    try:
        decl=json.loads(opts.declaration.read_text(encoding='utf-8-sig'));registration=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'PaMagus Linux','source_root':str(opts.repo.resolve()),'python':sys.executable,'magus_source':{k:decl[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True);env=registration['environment_id'];svc.register_project({'id':'pa','name':'Local PaMagus','policy':{'engines':['magus.search'],'environments':[env],'input_roots':[str(work)],'max_seconds':90}})
        spec={'engine':'magus.search','gpu':0,'max_seconds':90,'idempotency_key':'pa-local','project_id':'pa','environment_id':env,'parameters':{'use_parallel':True,'num_para_generator':2,'num_para_calc':2},'inputs':{'config.yaml':inputs['config'],('inputFold/NEP/nep.txt' if opts.model else 'inputFold/EMT/emt.yaml'):inputs['model-NEP-nep' if opts.model else 'template-EMT-emt']}};draft=svc.prepare(spec);rid=draft['id'];ready=svc.validate(rid);assert ready['status']=='ready',ready['validation'];dispatch(svc,'POST','/api/run/submit',{'run_id':rid});deadline=time.monotonic()+95
        while time.monotonic()<deadline:
            svc.tick();r=svc.store.run(rid)
            if r['status'] in ('failed','succeeded','cancelled'):break
            time.sleep(.15)
        assert r['status']=='succeeded',(r['status'],r.get('error'),r.get('output_validation'));verified=science(Path(r['directory'])/'results',opts.model);assert verified['processes']==r['output_validation']['parallel_search'];assets=svc.collect(rid,['parallel-search.json','results/gen2.traj']);hashed={a['name']:a['sha256'] for a in assets['artifacts'] if a.get('sha256')};assert verified['processes']['final_sha256']==hashed['results/gen2.traj'] and 'parallel-search.json' in hashed;atomic_json(out/'report.json',{'status':'passed','scope':'Local WSL Worker scientific run',**verified,'draft':draft,'ended':r,'collected':assets});print('PaMagus local',rid,verified['numerics'])
    finally:svc.close();svc.store.db.close()


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('output',type=Path);p.add_argument('--family',choices=('slurm','lsf'));p.add_argument('--model',type=Path);p.add_argument('--bwrap',type=Path);p.add_argument('--declaration',type=Path);p.add_argument('--repo',type=Path);o=p.parse_args();(queue if o.family else local)(o)
