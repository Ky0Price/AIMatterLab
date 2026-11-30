"""Real native layer generation in isolated scheduler allocations. Audit only the transferred project artifacts."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
from runpy import run_path
import shutil
import sys

import numpy as np
import yaml
from ase.io import read

worker=Path(__file__).resolve().parents[1]/'backend/worker';sys.path[:0]=[str(worker),str(worker/'tests')]
from studio_worker.compute.ssh_service import scheduler_profile
from studio_worker.infrastructure.util import atomic_json
from studio_worker.tools import magus_layer_queue as layer
from test_cluster_roadmap import IsolatedSchedulerTransport
from test_resource_tools import ResourceToolsTest


def export_assets(d,col,draft):
    assets={a['id']:a for a in col['files']};manifest=col['manifest'];assert manifest['project_id']==draft['project_id'] and manifest['run_id']==draft['id'] and len(manifest['files'])==len(assets)
    out=d/'collected';out.mkdir();atomic_json(out/'transfer.json',manifest)
    for item in manifest['files']:
        a=assets[item['artifact_id']];assert a['name']==item['name'] and a['project_id']==manifest['project_id'] and a['run_id']==manifest['run_id'];p=out/a['name'];assert p.resolve().is_relative_to(out.resolve());p.parent.mkdir(exist_ok=True,parents=True);shutil.copyfile(a['path'],p);assert sha256(p.read_bytes()).hexdigest()==a['sha256']==item['sha256']
    return out/'simulation'


def verify(sim,run,observations):
    load=lambda n:json.loads((sim/n).read_bytes());hs=lambda n:sha256((sim/n).read_bytes()).hexdigest();q=load('layer-geometry.json');rt=load(layer.RUNTIME);r=load('magus-receipt.json');pr=load('generation-workers.json');v=r['output_validation'];params=run['parameters'];id_=run['id'];snap={s['name']:s['sha256'] for s in run['snapshots']};cfg=yaml.safe_load((sim/'config.yaml').read_text())
    assert r['native_exit_code']==0 and r['status']==v['status']=='passed' and r['source_commit']=='eff10ec6c1edf641b57fc320883f01ae21b51e5c' and r['function']=='generate' and v['layer_geometry']==q;assert r['magus_layer']==run['bound_invocation']['version']['magus_layer']==layer.binding(rt);assert q['group_family']==cfg['spg_type'] and q['group_numbers']==cfg['spacegroup'] and q['cell_height_setting_A']==cfg['vacuum_thickness'] and q['spglib']==rt['spglib'];assert r['argv']==['generate','-i','config.yaml','-n','8','-j',str(params['workers']),*(['--chunk-size','2'] if params['workers']==2 else []),'--formula-pool','formula-pool.txt'];assert v['path']=='gen.traj' and r['generation']['written']==v['frames']==8
    for n in ('config.yaml','formula-pool.txt','gen.traj','log.txt','layer-geometry.json',layer.RUNTIME,'generation-workers.json','magus-frames.jsonl'):assert v['artifacts'][n]['sha256']==hs(n)
    assert snap=={n:hs(n) for n in ('config.yaml','formula-pool.txt')} and pr['pool']==q['pool']=='formula-pool.txt' and pr['pool_sha256']==snap['formula-pool.txt'] and pr['trajectory_sha256']==hs('gen.traj') and pr['run_id']==id_ and pr['requested']==pr['written']==8
    assert pr['workers']==params['workers'] and len(pr['chunks'])==(4 if pr['workers']==2 else 0) and all(c['generated']==c['written']==c['requested']==2 and not c['errors'] for c in pr['chunks']) and pr['parent_pid'] not in pr['observed_worker_pids'];assert pr['worker_seeds']=={str(pid):[int(id_[i:i+8],16) for i in (0,8,16)]+[pid] for pid in pr['observed_worker_pids']}
    frames=read(sim/'gen.traj',':');assert len(frames)==len(observations)==8 and len({sha256(a.positions.tobytes()+a.cell.array.tobytes()).digest() for a in frames})==8
    for i,(a,ob) in enumerate(zip(frames,observations)):
        b=ob['structure'];assert ob['sha256']==hs('gen.traj') and b['frame']==i and b['pbc']==a.pbc.tolist()==[True,True,False] and 'energy_eV' not in b and 'max_force_eV_A' not in b;np.testing.assert_array_equal(a.positions,b['positions']);np.testing.assert_array_equal(a.cell.array,b['cell'])
    selected=('log.txt','formula-pool.txt','layer-geometry.json','gen.traj');entries=[{'name':n,'sha256':hs(n),'hash_status':'snapshot'} for n in selected];checks=run_path(str(Path(__file__).with_name('magus-layer-generate-smoke.py')))['verify'](q,sim,{'artifacts':entries});assert min(f['gap_A'] for f in checks['frames'])>0 and (max(f['thickness_A'] for f in checks['frames'])<1e-6 if q['group_family']=='plane' else max(f['thickness_A'] for f in checks['frames'])>.05)
    return {**checks,'workers':pr['workers'],'worker_pids':pr['observed_worker_pids'],'chunks':len(pr['chunks']),'runtime':r['magus_layer'],'config_sha256':hs('config.yaml'),'gen_sha256':hs('gen.traj')}


def run(o):
    f=ResourceToolsTest();f.setUp();sched=IsolatedSchedulerTransport(f.root,o.family);f.scheduler=sched
    try:
        svc=f.service;w=f.workspace/'workfile';scheduler_profile(svc,{'id':'layers','name':'Isolated '+o.family,'scheduler':o.family,'queue':'short','environment':{'executables':{'python':sys.executable,'bwrap':str(o.bwrap.resolve(strict=True))}},'limits':{'cpus':2,'gpus':0,'memory_mb':2048},'read_roots':[str(f.root)],'remote_root':str(f.root/'runs')});proj=svc.store.get('project','research');proj['policy'].update(clusters=['layers'],max_seconds=150);svc.register_project(proj)
        recipe=next(r for r in f.call('list',f.source)['magus_recipes'] if r['id']==layer.RECIPE);plan=f.call('plan',{**f.source,'request_id':'layer-test','project_id':'research','cluster_id':'layers','environment_id':'cluster:layers','route':'custom','manifest':recipe});f.start(plan);active=run_path(str(Path(__file__).with_name('magus-queue-smoke.py')))['wait_for_test_allocation'](f,plan);atomic_json(o.out/'setup.json',active);assert active['status']=='active',active.get('message');assert not f.call('list',f.source)['magus_jobs'];svc.register_project({'id':'bn','name':'BN on '+o.family,'policy':{**proj['policy'],'engines':['private.'+layer.RECIPE]}});choice,=f.call('list',f.source)['magus_jobs'];assert choice['project_id']=='bn' and choice['magus_layer'];cases=[]
        for kind in ['plane','layer','wrong-group']:
            d=o.out/kind;d.mkdir();flat=kind=='plane';mult=2 if flat else 3;workers=(1 if flat else 2) if o.family=='slurm' else (2 if flat else 1);cfg=yaml.safe_load(recipe['test']['inputs']['config']['text']);cfg.update(spg_type='layer' if kind=='layer' else 'plane',spacegroup=[2,18] if kind=='wrong-group' else [2],min_n_atoms=mult*2,max_n_atoms=mult*2,min_thickness=1 if flat else 2,max_thickness=3 if flat else 5,vacuum_thickness=(17 if flat else 23)+(o.family=='lsf'));(w/(kind+'.yaml')).write_text(yaml.safe_dump(cfg));(w/(kind+'.pool')).write_text(f'{mult}\n');resources={'cpus':workers,'gpus':0,'memory_mb':768};params={'number':8,'workers':workers,'chunk_size':2 if workers==2 else 0};spec={**f.source,**{k:choice[k] for k in ('activation_id','project_id','environment_id','cluster_id')},'request_id':'layer-science-'+kind,'name':'BN · '+kind,'resources':resources,'inputs':{'config':str(w/(kind+'.yaml')),'formula-pool':str(w/(kind+'.pool'))},'parameters':params,'max_seconds':120}
            if workers==2:
                before=f.submission_count()
                try:f.call('magus-job',{**spec,'resources':{**resources,'cpus':1}})
                except ValueError as exc:assert 'workers' in str(exc)
                else:raise AssertionError('Oversubscribed draft accepted')
                assert f.submission_count()==before
            draft=f.call('magus-job',spec);assert f.call('magus-job',spec)['id']==draft['id'];act=lambda action,**kw:f.call('magus-job-action',{**f.source,'run_id':draft['id'],'action':action,**kw});sent=act('submit');assert act('submit')['job_id']==sent['job_id'];work=Path(draft['remote_directory']);sched.finish(sent['job_id'],work);ended=act('status');assert not any(l.startswith(('#SBATCH --time=','#BSUB -W ')) for l in draft['script'].splitlines());assert draft['resources']['gpus']==0
            if kind=='wrong-group':
                assert ended['status']=='failed' and '1 to 17' in (work/'console.log').read_text() and not (work/'simulation/gen.traj').exists();negative={'job_id':sent['job_id'],'run_id':draft['id'],'status':ended['status']};atomic_json(d/'report.json',negative);continue
            assert ended['status']=='succeeded',(ended.get('exit'),(work/'console.log').read_text()[-1500:]);col=act('collect');sim=export_assets(d,col,draft);obs=[act('result',name='simulation/gen.traj',frame=i) for i in range(8)];previews={s:act('result',name=s) for s in ['simulation/magus-receipt.json','simulation/generation-workers.json']};atomic_json(d/'report.json',{'choice':choice,'recipe':recipe,'draft':draft,'ended':ended,'submitted':sent,'collection':{k:col[k] for k in ('run','files','manifest')},'previews':previews,'observations':obs});checks=verify(sim,draft,obs);atomic_json(d/'checks.json',checks);cases.append({'case':kind,'job_id':sent['job_id'],'run_id':draft['id'],**checks});print(o.family,kind,sent['job_id'],checks['worker_pids'],checks['atom_symmetry_matches'],flush=True)
        assert f.submission_count()==4;atomic_json(o.out/'report.json',{'scheduler':o.family,'configuration_job_id':active['test']['job_id'],'runtime':choice['magus_layer'],'cases':cases,'negative':negative})
    finally:
        for job in f.service.store.list('cluster-run'):
            src=Path(job['remote_directory']);dest=o.out/job['id'];dest.mkdir();atomic_json(dest/'run.json',job)
            for n in ('console.log','queue.err','exit.json','simulation/log.txt'):
                if (src/n).is_file():shutil.copyfile(src/n,dest/Path(n).name)
        f.doCleanups()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('out',type=Path);p.add_argument('--bwrap',type=Path,required=True);p.add_argument('--family',choices=['slurm','lsf'],required=True);o=p.parse_args();o.out.mkdir(exist_ok=False);run(o)
