"""Independent local or simulated scheduler SMFR job using the selected scientific Python."""
import argparse
import json
import shutil
import sys
import time
from pathlib import Path
from runpy import run_path
import yaml
from magus_smfr_validation import science
worker=Path(__file__).resolve().parents[1]/'backend/worker';sys.path[:0]=[str(worker),str(worker/'tests')]
from studio_worker.infrastructure.util import atomic_json


def inputs(work,model):
    fn='search-smfr-nep' if model else 'search-smfr';stage='NEP' if model else 'EMT';name='nep.txt' if model else 'emt.yaml';port='model-NEP-nep' if model else 'template-EMT-emt'
    cfg={'formulaType':'fix','structureType':'bulk','symbols':['C' if model else 'Al'],'formula':[1],'min_n_atoms':8,'max_n_atoms':8,'minVolume':50 if model else 110,'maxVolume':65 if model else 157,'dRatio':.85,'spacegroup':[2,3,5,10,12,47],'initSize':12 if model else 6,'popSize':20 if model else 10,'numGen':2,'saveGood':2,'randRatio':.9,'rand_ratio':.9,'spg_miner':{'mine_ratio':.8,'mine_probabilities':.8},'frag_gen':{'neighbor_dis':2.5 if model else 3.9,'path_length_cut':2,'n_community':[2,7]},'MainCalculator':{'calculator':'nep-noselect' if model else 'emt','jobPrefix':stage,'mode':'serial','maxStep':2,'relaxLattice':False}}
    (work/'science.yaml').write_text(yaml.safe_dump(cfg));(work/(fn+'.yaml')).write_text(yaml.safe_dump({**cfg,'initSize':3,'numGen':1}));(work/'formula-pool.txt').write_text('8\n')
    if model:shutil.copyfile(model,work/name)
    else:(work/name).write_text('{}\n')
    common={'formula-pool':str(work/'formula-pool.txt'),'config':str(work/'science.yaml'),port:str(work/name)}
    return 'magus-'+fn,common,{'formula-pool.txt':common['formula-pool'],'config.yaml':common['config'],f'inputFold/{stage}/{name}':common[port]}


def local(o):
    from studio_worker.compute.service import Service
    from studio_worker.transport.routes import dispatch
    w=o.output/'inputs';w.mkdir();_,_,files=inputs(w,o.model);svc=Service(o.output/'worker',schedule=False)
    try:
        decl=json.loads(o.declaration.read_text(encoding='utf-8-sig'));env=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'SMFR local · pymatgen','source_root':str(o.repo.resolve()),'python':sys.executable,'magus_source':{k:decl[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id'];svc.register_project({'id':'smfr','name':'Local SMFR','policy':{'engines':['magus.search'],'environments':[env],'input_roots':[str(w)],'max_seconds':120}})
        draft=svc.prepare({'engine':'magus.search','gpu':0,'max_seconds':120,'idempotency_key':'smfr-science','project_id':'smfr','environment_id':env,'parameters':{'use_smfr':True},'inputs':files});rid=draft['id'];ready=svc.validate(rid);assert ready['status']=='ready',ready['validation'];dispatch(svc,'POST','/api/run/submit',{'run_id':rid});deadline=time.monotonic()+130
        while time.monotonic()<deadline:
            svc.tick();r=svc.store.run(rid)
            if r['status'] in ('failed','succeeded','cancelled'):break
            time.sleep(.15)
        assert r['status']=='succeeded',(r['status'],r.get('exit'),r.get('output_validation'));verified=science(Path(r['directory'])/'results',o.model);assets=svc.collect(rid,['smfr-results.json','results/gen2.traj']);assert r['output_validation']['smfr']['generations'][-1]['fragment_frames']==verified['numerics'][-1]['geometry_verified_candidates'];atomic_json(o.output/'report.json',{'status':'passed','draft':draft,'ended':r,'collection':assets,**verified});print(rid,verified['numerics'])
    finally:svc.close();svc.store.db.close()


def queue(o):
    from test_resource_tools import ResourceToolsTest
    from test_cluster_roadmap import IsolatedSchedulerTransport
    from studio_worker.compute.ssh_service import scheduler_profile
    f=ResourceToolsTest();f.setUp();s=IsolatedSchedulerTransport(f.root,o.family);f.scheduler=s
    try:
        svc=f.service;work=f.workspace/'workfile';key,files,_=inputs(work,o.model);scheduler_profile(svc,{'id':'smfr','name':'Isolated SMFR','scheduler':o.family,'queue':'short','environment':{'executables':{'python':sys.executable}},'limits':{'cpus':2,'gpus':0,'memory_mb':2048},'remote_root':str(f.root/'runs'),'read_roots':[str(f.root)]});p=svc.store.get('project','research');p['policy'].update(clusters=['smfr'],max_seconds=120);svc.register_project(p);recipe=next(r for r in f.call('list',f.source)['magus_recipes'] if r['id']==key)
        plan=f.call('plan',{**f.source,'request_id':'review-smfr','route':'custom','manifest':recipe,'project_id':'research','cluster_id':'smfr','environment_id':'cluster:smfr'});f.start(plan);done=run_path(str(Path(__file__).with_name('magus-queue-smoke.py')))['wait_for_test_allocation'](f,plan);assert done['status']=='active',done.get('message');svc.register_project({'id':'smfr-science','name':'Fragment search','policy':{**p['policy'],'engines':['private.'+key]}});choice,=f.call('list',f.source)['magus_jobs'];spec={**f.source,**{k:choice[k] for k in ('activation_id','project_id','environment_id','cluster_id')},'name':'Two-generation SMFR study','request_id':'run-smfr-science','resources':{'cpus':1,'gpus':0,'memory_mb':512},'parameters':{},'inputs':files,'max_seconds':120};draft=f.call('magus-job',spec);act=lambda action,**kw:f.call('magus-job-action',{**f.source,'run_id':draft['id'],'action':action,**kw});submitted=act('submit');assert act('submit')['job_id']==submitted['job_id'];folder=Path(draft['remote_directory']);s.finish(submitted['job_id'],folder);ended=act('status');assert ended['status']=='succeeded',ended;col=act('collect');preview=act('result',name='simulation/magus-receipt.json');obs=act('result',name='simulation/final-generation.traj',frame=0);verified=science(folder/'simulation',o.model);assert json.loads(preview['text'])['output_validation']['smfr']['generations'][-1]['fragment_frames']==verified['numerics'][-1]['geometry_verified_candidates'] and obs['structure']['n_atoms']==8;assert f.submission_count()==2 and not any(x.startswith(('#SBATCH --time=','#BSUB -W ')) for x in draft['script'].splitlines());atomic_json(o.output/'report.json',{'status':'passed','choice':choice,'recipe':recipe,'draft':draft,'submitted':submitted,'ended':ended,'collection':{k:col[k] for k in ('files','manifest','run')},'observations':[obs],'previews':{preview['name']:preview},**verified});print(submitted['job_id'],verified['numerics'])
    finally:
        for r in f.service.store.list('cluster-run'):
            d=Path(r['remote_directory']);dest=o.output/r['id'];dest.mkdir();atomic_json(dest/'run.json',r)
            for n in ('console.log','validation.stderr','simulation'):
                if (d/n).is_dir():shutil.copytree(d/n,dest/n)
                elif (d/n).is_file():shutil.copyfile(d/n,dest/n)
        f.doCleanups()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('output',type=Path);p.add_argument('--family',choices=['slurm','lsf']);p.add_argument('--repo',type=Path);p.add_argument('--declaration',type=Path);p.add_argument('--model',type=Path);o=p.parse_args();o.output.mkdir(exist_ok=False,parents=True);(queue if o.family else local)(o)
