"""Run genuine molecular generation in isolated Slurm/LSF batch scripts; analyze transferred project assets only."""
import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
from runpy import run_path
import shutil
import sys

import numpy as np
import yaml
from ase.build import molecule
from ase.io import read,write

worker=Path(__file__).resolve().parents[1]/'backend/worker';sys.path[:0]=[str(worker),str(worker/'tests')]
from studio_worker.compute.ssh_service import scheduler_profile
from studio_worker.infrastructure.util import atomic_json
from studio_worker.tools import magus_molecular_queue as mq
from test_cluster_roadmap import IsolatedSchedulerTransport
from test_resource_tools import ResourceToolsTest


def verify(sim,run,observations):
    load=lambda n:json.loads((sim/n).read_bytes());hs=lambda n:sha256((sim/n).read_bytes()).hexdigest()
    q=load('molecular-geometry.json');rt=load(mq.RUNTIME);r=load('magus-receipt.json');pr=load('generation-workers.json');v=r['output_validation'];p=run['parameters'];n=p['number'];workers=p['workers'];cfg=yaml.safe_load((sim/'config.yaml').read_bytes());snap={s['name']:s['sha256'] for s in run['snapshots']};assert set(snap)=={'config.yaml','formula-pool.txt',*mq.BLOCKS};assert all(hs(k)==h for k,h in snap.items());assert r['native_exit_code']==0 and r['status']==v['status']=='passed' and r['source_commit']=='eff10ec6c1edf641b57fc320883f01ae21b51e5c' and r['function']=='generate' and v['molecular_geometry']==q and q['generator']=='MoleculeSPGGenerator';assert mq.binding(rt)==r['magus_molecular']==run['bound_invocation']['version']['magus_molecular']
    assert r['argv']==['generate','-i','config.yaml','-n',str(n),'-j',str(workers),*(['--chunk-size',str(p['chunk_size'])] if workers>1 else []),'--formula-pool','formula-pool.txt'];assert v['path']=='gen.traj' and r['generation']['written']==v['frames']==n
    for name in ('config.yaml','formula-pool.txt',*mq.BLOCKS,'gen.traj','log.txt','molecular-geometry.json',mq.RUNTIME,'generation-workers.json','magus-frames.jsonl'):assert v['artifacts'][name]['sha256']==hs(name)
    for name,f in q['files'].items():assert hs(name)==f['sha256']
    assert all(hs(b['name'])==b['sha256'] for b in q['blocks']) and [b['name'] for b in q['blocks']]==cfg['inputMols'];assert pr['run_id']==run['id'] and pr['trajectory_sha256']==hs('gen.traj') and pr['pool_sha256']==hs('formula-pool.txt') and pr['requested']==pr['written']==n and pr['workers']==workers and len(pr['chunks'])==(n//p['chunk_size'] if workers>1 else 0);assert all(c['requested']==c['written']==c['generated'] and not c['errors'] for c in pr['chunks']);assert pr['parent_pid'] not in pr['observed_worker_pids'] and pr['worker_seeds']=={str(pid):[int(run['id'][i:i+8],16) for i in (0,8,16)]+[pid] for pid in pr['observed_worker_pids']}
    inspect=run_path(str(Path(__file__).with_name('magus-molecular-generate-smoke.py')))['measurements'];pool=np.atleast_2d(np.loadtxt(sim/'formula-pool.txt',dtype=int,ndmin=2));allowed=pool@np.atleast_2d(cfg['formula']);rows=[];hist=Counter();swapped=cfg['inputMols'][0]==mq.BLOCKS[1]
    for i,(a,b,ob) in enumerate(zip(read(sim/'gen.traj',':'),q['frames'],observations,strict=True)):
        k=a.symbols.count('H')//2;l=a.symbols.count('C');assert len(a)==3*(k+l) and a.symbols.count('O')==k+2*l;counts=[l,k] if swapped else [k,l];hits=np.flatnonzero(np.all(allowed==counts,axis=1));assert b['verified'] and counts==b['counts']==b['expected_counts'] and len(hits);meas=inspect(a,[k,l]);assert abs(b['closest_distinct_block_A']-meas['min_contact_A'])<1e-8 and meas['max_bond_error_A']<1e-6 and meas['max_angle_error_deg']<.001 and abs(b['volume_A3']-meas['volume_A3'])<1e-7
        if cfg['formulaType']=='var':assert b['compatible_pool_rows']==len(hits) and b['pool_rows_preview']==(hits+1).tolist() and b['unit_counts']==(pool[hits[0]].tolist() if len(hits)==1 else None)
        s=ob['structure'];assert ob['sha256']==hs('gen.traj') and s['frame']==i and s['pbc']==[True]*3 and 'energy_eV' not in s;np.testing.assert_array_equal(s['positions'],a.positions);np.testing.assert_array_equal(s['cell'],a.cell.array);hist[tuple(counts)]+=1;rows.append(meas)
    assert len(rows)==n and set(hist)<={tuple(row) for row in allowed};return {'histogram':{'/'.join(map(str,k)):v for k,v in sorted(hist.items())},'block_order':cfg['inputMols'],'molecules':sum(x['molecules'] for x in rows),'crossing_bonds':sum(x['boundary_crossing_bonds'] for x in rows),'max_bond_error_A':max(x['max_bond_error_A'] for x in rows),'max_angle_error_deg':max(x['max_angle_error_deg'] for x in rows),'runtime_sha256':r['magus_molecular']['sha256'],'worker_pids':pr['observed_worker_pids'],'chunks':len(pr['chunks']),'config_sha256':hs('config.yaml'),'gen_sha256':hs('gen.traj')}


def main(o):
    f=ResourceToolsTest();f.setUp();sched=IsolatedSchedulerTransport(f.root,o.family);f.scheduler=sched
    try:
        svc=f.service;w=f.workspace/'workfile';scheduler_profile(svc,{'id':'mol','name':'Isolated '+o.family,'scheduler':o.family,'queue':'short','environment':{'executables':{'python':sys.executable,'bwrap':str(o.bwrap.resolve(strict=True))}},'limits':{'cpus':2,'gpus':0,'memory_mb':2048},'read_roots':[str(f.root)],'remote_root':str(f.root/'runs')});proj=svc.store.get('project','research');proj['policy'].update(clusters=['mol'],max_seconds=150);svc.register_project(proj)
        recipe=next(r for r in f.call('list',f.source)['magus_recipes'] if r['id']==mq.RECIPE);plan=f.call('plan',{**f.source,'request_id':'molecular-test','project_id':'research','cluster_id':'mol','environment_id':'cluster:mol','route':'custom','manifest':recipe});f.start(plan);active=run_path(str(Path(__file__).with_name('magus-queue-smoke.py')))['wait_for_test_allocation'](f,plan);atomic_json(o.out/'setup.json',active);assert active['status']=='active',active.get('message');assert not f.call('list',f.source)['magus_jobs'];svc.register_project({'id':'crystals','name':'Molecular crystals on '+o.family,'policy':{**proj['policy'],'engines':['private.'+mq.RECIPE]}});choice,=f.call('list',f.source)['magus_jobs'];assert choice['project_id']=='crystals' and choice['magus_molecular'];cases=[]
        for name,formula in [('water','H2O'),('carbon-dioxide','CO2')]:write(w/(name+'.xyz'),molecule(formula),format='xyz')
        for kind in ('fixed','variable','bad-pool'):
            d=o.out/kind;d.mkdir();cfg=yaml.safe_load(recipe['test']['inputs']['config']['text']);lsf=o.family=='lsf';fixed=kind=='fixed';workers=1 if fixed!=lsf else 2;ambig=not fixed and lsf
            cfg.update(formulaType='fix' if fixed else 'var',spacegroup=[1],minVolume=350,maxVolume=470,inputMols=list(reversed(mq.BLOCKS)) if lsf else list(mq.BLOCKS),min_n_atoms=9 if fixed else 12 if ambig else 6,max_n_atoms=9 if fixed else 12,formula=[2,1] if fixed else [[1,0],[0,1],[1,1]] if ambig else [[1,1],[0,1]])
            if not fixed:cfg['full_ele']=False
            (w/(kind+'.yaml')).write_text(yaml.safe_dump(cfg));(w/(kind+'.pool')).write_text('0 0\n' if kind=='bad-pool' else '1\n' if fixed else '2 2 0\n1 1 1\n0 0 2\n' if ambig else '0 2\n1 0\n1 1\n2 0\n');n=16 if not fixed and not ambig else 6;rs={'cpus':workers,'gpus':0,'memory_mb':1024};params={'number':n,'workers':workers,'chunk_size':2 if workers>1 else 0}
            inputs={'config':str(w/(kind+'.yaml')),'formula-pool':str(w/(kind+'.pool')),'block-1':str(w/'water.xyz'),'block-2':str(w/'carbon-dioxide.xyz')};spec={**f.source,**{k:choice[k] for k in ('activation_id','project_id','environment_id','cluster_id')},'request_id':'molecular-science-'+kind,'name':'Molecular · '+kind,'resources':rs,'inputs':inputs,'parameters':params,'max_seconds':120}
            if workers==2:
                before=f.submission_count()
                try:f.call('magus-job',{**spec,'resources':{**rs,'cpus':1}})
                except ValueError as exc:assert 'workers' in str(exc)
                else:raise AssertionError('Oversubscribed draft accepted')
                assert f.submission_count()==before
            draft=f.call('magus-job',spec);assert f.call('magus-job',spec)['id']==draft['id'];act=lambda action,**kw:f.call('magus-job-action',{**f.source,'run_id':draft['id'],'action':action,**kw});sent=act('submit');assert act('submit')['job_id']==sent['job_id'];work=Path(draft['remote_directory']);sched.finish(sent['job_id'],work);ended=act('status');assert not any(l.startswith(('#SBATCH --time=','#BSUB -W ')) for l in draft['script'].splitlines())
            if kind=='bad-pool':
                assert ended['status']=='failed' and 'formula_pool' in (work/'console.log').read_text() and not (work/'simulation/gen.traj').exists();negative={'job_id':sent['job_id'],'run_id':draft['id'],'status':ended['status']};atomic_json(d/'report.json',negative);continue
            assert ended['status']=='succeeded',(ended.get('exit'),(work/'console.log').read_text()[-1600:]);col=act('collect');sim=run_path(str(Path(__file__).with_name('magus-layer-queue-smoke.py')))['export_assets'](d,col,draft);obs=[act('result',name='simulation/gen.traj',frame=i) for i in range(n)];previews={k:act('result',name=k) for k in ['simulation/magus-receipt.json','simulation/generation-workers.json']};atomic_json(d/'report.json',{'recipe':recipe,'choice':choice,'draft':draft,'ended':ended,'submitted':sent,'collection':{k:col[k] for k in ('run','files','manifest')},'previews':previews,'observations':obs});q=verify(sim,draft,obs);atomic_json(d/'checks.json',q);cases.append({'case':kind,'job_id':sent['job_id'],'run_id':draft['id'],**q});print(o.family,kind,draft['id'],q,flush=True)
        assert f.submission_count()==4;atomic_json(o.out/'report.json',{'scheduler':o.family,'configuration_job_id':active['test']['job_id'],'runtime':choice['magus_molecular'],'cases':cases,'negative':negative})
    finally:
        for job in f.service.store.list('cluster-run'):
            src=Path(job['remote_directory']);dest=o.out/job['id'];dest.mkdir();atomic_json(dest/'run.json',job)
            for name in ('console.log','validation.stderr','queue.err','exit.json','simulation/log.txt','simulation/molecular-geometry.json','simulation/generation-workers.json','simulation/gen.traj'):
                if (src/name).is_file():shutil.copyfile(src/name,dest/Path(name).name)
        f.doCleanups()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('out',type=Path);p.add_argument('--family',choices=('slurm','lsf'),required=True);p.add_argument('--bwrap',type=Path,required=True);o=p.parse_args();o.out.mkdir(exist_ok=False);main(o)
