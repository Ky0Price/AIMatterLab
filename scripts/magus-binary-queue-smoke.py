"""Run a tested queue recipe in a separate scientific project. Re-evaluate only transferred search assets."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
from runpy import run_path
import shutil
import sys
import tempfile
from zipfile import ZipFile

import yaml
from ase.io import read

worker=Path(__file__).resolve().parents[1]/'backend/worker';sys.path[:0]=[str(worker),str(worker/'tests')]
from studio_worker.compute.ssh_service import scheduler_profile
from studio_worker.infrastructure.util import atomic_json
from studio_worker.tools.magus_binary_queue import binding
from test_cluster_roadmap import IsolatedSchedulerTransport
from test_resource_tools import ResourceToolsTest


def verify(export,draft):
    sim=export/'simulation';load=lambda n:json.loads((sim/n).read_bytes());digest=lambda b:sha256(b).hexdigest();receipt=load('magus-receipt.json');q=load('binary-hull.json');rt=load('binary-runtime.json');out=receipt['output_validation'];expected=draft['bound_invocation']['version']['magus_binary_hull'];snap={s['name']:s['sha256'] for s in draft['snapshots']}
    assert draft['engine']=='private.magus-search-binary-emt' and receipt['source_commit']=='eff10ec6c1edf641b57fc320883f01ae21b51e5c' and receipt['function']=='search' and receipt['status']=='passed' and receipt['native_exit_code']==0 and receipt['argv']==['search','-i','config.yaml','--formula-pool','formula-pool.txt'];assert out['status']=='passed' and q==out['binary_hull'] and expected==receipt['magus_binary_hull']==binding(rt);assert q['symbols']==['Al','Cu'] and len(q['generations'])==2 and q['mode']=='binary-emt-hull'
    assert snap=={'config.yaml':q['config_sha256'],'inputFold/EMT/emt.yaml':q['template_sha256'],'formula-pool.txt':q['pool_sha256']}
    for n in ['binary-hull-files.zip','binary-hull.json','binary-runtime.json','final-generation.traj','magus-frames.jsonl']:assert digest((sim/n).read_bytes())==out['artifacts'][n]['sha256']
    assert q['files']['results/gen2.traj']==out['artifacts']['final-generation.traj']['sha256'];members=set(snap)|set(q['files'])|{'binary-hull.json','binary-runtime.json'}
    with ZipFile(sim/'binary-hull-files.zip') as z,tempfile.TemporaryDirectory() as d:
        dest=Path(d);hs=json.loads(z.read('files.json'));assert set(hs)==members and len(z.namelist())==len(members)+1 and set(z.namelist())==members|{'files.json'} and snap.items()<=hs.items() and q['files'].items()<=hs.items();assert q==json.loads(z.read('binary-hull.json')) and rt==json.loads(z.read('binary-runtime.json'))
        for name in members:
            p=dest/name;assert p.resolve().is_relative_to(dest);data=z.read(name);assert digest(data)==hs[name];p.parent.mkdir(exist_ok=True,parents=True);p.write_bytes(data)
        approved={tuple(map(int,line.split())) for line in (dest/'formula-pool.txt').read_text().splitlines() if line.strip()};visited=set()
        for g in q['generations']:
            n=g['generation'];init=read(dest/f'results/init{n}.traj',':');raw=read(dest/f'results/raw{n}.traj',':');before={a.info['identity']:a for a in init};assert len(before)==len(init)==g['proposed'] and len(raw)==g['returned']
            for a in raw:
                k=a.info['identity'];c=tuple(a.symbols.count(s) for s in q['symbols']);assert c in approved and c==tuple(before[k].symbols.count(s) for s in q['symbols']);visited.add(c)
        entries=[{'name':n,'sha256':hs[n],'hash_status':'snapshot'} for n in set(q['files'])|{'binary-hull.json'}];checks=run_path(str(Path(__file__).with_name('magus-binary-hull-smoke.py')))['check'](q,dest,{'artifacts':entries});checks.update(archive_members=len(members),counts=sorted(visited),native_synthetic_calls=sum(g['artificial_reference_calls'] for g in q['generations']),force_criterion_met=sum(p['max_force']<q['eps_eV_A'] for p in q['pooled']))
    return checks


def run(o):
    f=ResourceToolsTest();f.setUp();sched=IsolatedSchedulerTransport(f.root,o.family);f.scheduler=sched;rid='magus-search-binary-emt'
    try:
        svc=f.service;w=f.workspace/'workfile';cfg=yaml.safe_load((o.local/'inputs/config.yaml').read_bytes());cfg['numGen']=2;cfg['MainCalculator']['pressure']=3;cfg['MainCalculator']['maxStep']=12
        (w/'binary-search.yaml').write_text(yaml.safe_dump({**cfg,'numGen':1,'initSize':4,'popSize':4,'saveGood':1}));(w/'binary-pool.txt').write_text('4 0\n3 1\n2 2\n1 3\n0 4\n');(w/'science-emt.yaml').write_text('{}\n');scheduler_profile(svc,{'id':'bh','name':'Isolated '+o.family,'scheduler':o.family,'queue':'short','environment':{'executables':{'python':sys.executable}},'limits':{'cpus':2,'gpus':0,'memory_mb':2048},'read_roots':[str(f.root)],'remote_root':str(f.root/'runs')});proj=svc.store.get('project','research');proj['policy'].update(clusters=['bh'],max_seconds=240);svc.register_project(proj)
        recipe=next(r for r in f.call('list',f.source)['magus_recipes'] if r['id']==rid);plan=f.call('plan',{**f.source,'request_id':'review-binary','route':'custom','manifest':recipe,'project_id':'research','cluster_id':'bh','environment_id':'cluster:bh'});f.start(plan);active=run_path(str(Path(__file__).with_name('magus-queue-smoke.py')))['wait_for_test_allocation'](f,plan);assert active['status']=='active',active.get('message');assert not f.call('list',f.source)['magus_jobs'];svc.register_project({'id':'alloy','name':'Binary alloy phase search','policy':{**proj['policy'],'engines':['private.'+rid]}});choice,=f.call('list',f.source)['magus_jobs'];assert choice['project_id']=='alloy' and choice['recipe_id']==rid;cases=[];negative=None
        for key in ['ends','interior' if o.family=='slurm' else 'single','invalid-fitness']:
            d=o.output/key;d.mkdir();pool={'ends':'4 0\n3 1\n2 2\n1 3\n0 4\n','interior':'3 1\n2 2\n1 3\n','single':'2 2\n','invalid-fitness':'2 2\n'}[key];(w/(key+'.txt')).write_text(pool);(w/(key+'.yaml')).write_text(yaml.safe_dump({**cfg,'Fitness':['Enthalpy'] if key=='invalid-fitness' else ['Ehull'],'full_ele':key!='ends','ele_size':1 if key=='ends' else 0}));spec={**f.source,**{k:choice[k] for k in ('activation_id','project_id','environment_id','cluster_id')},'request_id':'alloy-'+key,'name':'Al–Cu · '+key,'resources':{'cpus':1,'gpus':0,'memory_mb':512},'inputs':{'config':str(w/(key+'.yaml')),'template-EMT-emt':str(w/'science-emt.yaml'),'formula-pool':str(w/(key+'.txt'))},'parameters':{},'max_seconds':180};draft=f.call('magus-job',spec);act=lambda action,**kw:f.call('magus-job-action',{**f.source,'run_id':draft['id'],'action':action,**kw});sent=act('submit');assert act('submit')['job_id']==sent['job_id'];work=Path(draft['remote_directory']);sched.finish(sent['job_id'],work);ended=act('status');assert not any(l.startswith(('#SBATCH --time=','#BSUB -W ')) for l in draft['script'].splitlines())
            if key=='invalid-fitness':
                assert ended['status']=='failed' and 'Ehull fitness' in (work/'console.log').read_text() and not (work/'simulation/binary-fitness.jsonl').exists();negative={'run_id':draft['id'],'job_id':sent['job_id'],'status':ended['status'],'reason':'Input requests enthalpy fitness, not Ehull; no search trace'};atomic_json(d/'report.json',negative);continue
            assert ended['status']=='succeeded',ended.get('exit');col=act('collect');m=col['manifest'];assets={a['id']:a for a in col['files']};assert m['run_id']==draft['id'] and m['project_id']=='alloy' and len(m['files'])==len(assets);export=d/'collected';export.mkdir();atomic_json(export/'transfer.json',m)
            for item in m['files']:
                a=assets[item['artifact_id']];assert a['name']==item['name'] and a['project_id']==m['project_id'] and a['run_id']==m['run_id'];p=export/a['name'];assert p.resolve().is_relative_to(export.resolve());p.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(a['path'],p);assert sha256(p.read_bytes()).hexdigest()==a['sha256']==item['sha256']
            preview=act('result',name='simulation/magus-receipt.json');obs=[act('result',name='simulation/final-generation.traj',frame=0)];atomic_json(d/'report.json',{'draft':draft,'submitted':sent,'ended':ended,'choice':choice,'recipe':recipe,'collection':{k:col[k] for k in ('files','manifest','run')},'previews':{preview['name']:preview},'observations':obs});checks=verify(export,draft);assert checks['sampled_both_endmembers']==(key=='ends') and (key!='single' or checks['native_synthetic_calls']==checks['fitness_calls']);atomic_json(d/'checks.json',checks);cases.append({'case':key,'run_id':draft['id'],'job_id':sent['job_id'],**checks});print(o.family,key,cases[-1],flush=True)
        assert negative and f.submission_count()==4;atomic_json(o.output/'report.json',{'family':o.family,'setup':active['test'],'runtime':choice['magus_binary_hull'],'cases':cases,'negative':negative})
    finally:
        for job in f.service.store.list('cluster-run'):
            src=Path(job['remote_directory']);dest=o.output/job['id'];dest.mkdir();atomic_json(dest/'run.json',job)
            for name in ('console.log','queue.err','exit.json','simulation/log.txt'):
                if (src/name).is_file():shutil.copyfile(src/name,dest/Path(name).name)
        f.doCleanups()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('output',type=Path);p.add_argument('--family',choices=['slurm','lsf'],required=True);p.add_argument('--local',type=Path,required=True);o=p.parse_args();o.output.mkdir(exist_ok=False);run(o)
