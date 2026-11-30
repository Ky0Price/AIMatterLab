"""Two queue API paths, real native ANI CPU calculation; transport and scheduler are isolated fixtures, not production SSH."""
import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
from runpy import run_path
import shutil
import sys
from zipfile import ZipFile

import numpy as np
from ase import Atoms
from ase.io import read, write

worker=Path(__file__).resolve().parents[1]/'backend/worker'
sys.path[:0]=[str(worker),str(worker/'tests')]
from studio_worker.compute.ssh_service import scheduler_profile
from studio_worker.infrastructure.util import atomic_json
from studio_worker.tools.magus_ani_queue import binding
from test_resource_tools import ResourceToolsTest
from test_cluster_roadmap import IsolatedSchedulerTransport


def geometries():
    # Rigid H-O-O-H torsion: fixed O-O and O-H lengths; mirrored angles have equal energy.
    angles=[0,60,-60,120,-120,180];frames=[];r=.97;half=.725;theta=np.deg2rad(101);x=r*np.cos(theta);y=r*np.sin(theta)
    for angle in angles:
        phi=np.deg2rad(angle);a=Atoms('HOOH',positions=[[-half+x,y,0],[-half,0,0],[half,0,0],[half-x,y*np.cos(phi),y*np.sin(phi)]],cell=[15,16,17],pbc=False);frames.append(a)
    return angles,frames


def collect_export(dest,draft,col):
    export=dest/'collected';export.mkdir();m=col['manifest'];assert (m['run_id'],m['project_id'])==(draft['id'],draft['project_id']);assets={a['id']:a for a in col['files']};assert len(assets)==len(m['files']);atomic_json(export/'transfer.json',m)
    for item in m['files']:
        a=assets[item['artifact_id']];assert (a['run_id'],a['project_id'],a['name'])==(draft['id'],draft['project_id'],item['name']);p=export/a['name'];assert p.resolve().is_relative_to(export.resolve());p.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(a['path'],p);assert sha256(p.read_bytes()).hexdigest()==item['sha256']==a['sha256']
    return export/'simulation'


def check_science(sim,draft,expected,angles,input_frames):
    data=lambda n:json.loads((sim/n).read_bytes());h=lambda b:sha256(b).hexdigest();receipt=data('magus-receipt.json');v=receipt['output_validation'];q=data('ani-results.json');ld=data('ani-loaded.json');assert (receipt['native_exit_code'],receipt['status'],receipt['function'])==(0,'passed','calculate') and receipt['argv']==['calculate','structures.traj','-i','config.yaml','--mode','scf'];assert v['ani']==q and v['frames']==len(angles) and q['frames'] and binding(q['runtime'])==binding(ld['runtime'])==expected==receipt['magus_ani']==draft['bound_invocation']['version']['magus_ani'];assert q['learned_tensors']==256 and ld['parameter_count']==2613280
    for n in ('out.traj','ani-loaded.json','ani-results.json','ani-batch.zip','magus-frames.jsonl'):assert h((sim/n).read_bytes())==v['artifacts'][n]['sha256']
    assert h((sim/'out.traj').read_bytes())==q['output_sha256']
    with ZipFile(sim/'ani-batch.zip') as z:
        hashes=json.loads(z.read('files.json'));assert set(hashes)=={'config.yaml','structures.traj','inputFold/ANI/ani.yaml','ani-results.json','ani-loaded.json'} and set(z.namelist())==set(hashes)|{'files.json'} and all(h(z.read(k))==v for k,v in hashes.items());assert all(hashes[s['name']]==s['sha256'] for s in draft['snapshots']);assert z.read('ani-results.json')==(sim/'ani-results.json').read_bytes() and z.read('ani-loaded.json')==(sim/'ani-loaded.json').read_bytes();source=read(BytesIO(z.read('structures.traj')),':',format='traj')
    frames=read(sim/'out.traj',':');energies=np.array([r['energy_eV'] for r in q['frames']]);spread=[r['sample_sd_eV'] for r in q['frames']];
    for a,b,c in zip(source,frames,input_frames,strict=True):assert a.get_chemical_symbols()==b.get_chemical_symbols()==['H','O','O','H'] and np.array_equal(a.positions,b.positions) and np.array_equal(a.positions,c.positions) and not b.pbc.any()
    errs=run_path(str(Path(__file__).with_name('magus-ani-smoke.py')))['verify'](sim,q);en=energies-energies.min();assert np.max(en)>.005 and np.allclose(energies[[1,3]],energies[[2,4]],atol=5e-6,rtol=0);return {'torsions_deg':angles,'energy_eV':energies.tolist(),'above_lowest_sample_eV':en.tolist(),'member_sample_sd_eV':spread,'max_member_mean_sd_force_stress_errors':errs,'frames':len(frames),'archived_members':len(hashes)}


def run(o):
    f=ResourceToolsTest();f.setUp();sched=IsolatedSchedulerTransport(f.root,o.family);f.scheduler=sched;rid='magus-calculate-ani';angles,frames=geometries();family=o.family
    try:
        svc=f.service;w=f.workspace/'workfile';config='symbols: [H, O]\nformula: [1, 1]\nMainCalculator: {calculator: ani, jobPrefix: ANI, mode: serial, pressure: 0}\n';(w/'ani-config.yaml').write_text(config);(w/'project.yaml').write_text(config);(w/'ani.yaml').write_text('{}\n');write(w/'molecule.traj',frames[0]);write(w/'torsion.traj',frames);bad=frames[1].copy();bad.set_initial_charges([1,0,0,0]);write(w/'charged.traj',bad)
        scheduler_profile(svc,{'id':'aq','name':'Isolated '+family,'scheduler':family,'queue':'short','environment':{'executables':{'python':sys.executable}},'limits':{'cpus':2,'gpus':0,'memory_mb':2048},'remote_root':str(f.root/'runs'),'read_roots':[str(f.root)]});project=svc.store.get('project','research');project['policy'].update(clusters=['aq'],max_seconds=150);svc.register_project(project);recipe=next(r for r in f.call('list',f.source)['magus_recipes'] if r['id']==rid);plan=f.call('plan',{**f.source,'request_id':'review-ani','route':'custom','manifest':recipe,'project_id':'research','cluster_id':'aq','environment_id':'cluster:aq'});f.start(plan);active=run_path(str(Path(__file__).with_name('magus-queue-smoke.py')))['wait_for_test_allocation'](f,plan);atomic_json(o.out/'setup.json',active);assert active['status']=='active',active.get('message');assert not f.call('list',f.source)['magus_jobs'];svc.register_project({'id':'peroxide','name':'Hydrogen peroxide torsion','policy':{**project['policy'],'engines':['private.'+rid]}});choice,=f.call('list',f.source)['magus_jobs'];assert choice['project_id']=='peroxide' and choice['magus_ani']['model']=='ANI-1ccx';inputs={'config':str(w/'project.yaml'),'structures':str(w/'torsion.traj'),'template-ANI-ani':str(w/'ani.yaml')};common={**f.source,**{k:choice[k] for k in ('activation_id','cluster_id','environment_id','project_id')},'name':'HOOH torsion','inputs':inputs,'parameters':{},'resources':{'cpus':1,'gpus':0,'memory_mb':1024},'max_seconds':115};negative={}
        for key,extra in [('wrong-project',{'project_id':'research'}),('GPU',{'resources':{**common['resources'],'gpus':1}})]:
            try:f.call('magus-job',{**common,**extra,'request_id':'bad-'+key.lower()})
            except (ValueError,PermissionError) as e:negative[key]=str(e)
            else:raise AssertionError(key)
        for key,p in [('torsions','torsion.traj'),('invalid-charge','charged.traj')]:
            dest=o.out/key;dest.mkdir();draft=f.call('magus-job',{**common,'request_id':'ani-'+key,'inputs':{**inputs,'structures':str(w/p)}});act=lambda action,**kw:f.call('magus-job-action',{**f.source,'run_id':draft['id'],'action':action,**kw});sent=act('submit');assert sent['job_id']==act('submit')['job_id'];root=Path(draft['remote_directory']);sched.finish(sent['job_id'],root);ended=act('status');assert not any(x.startswith(('#SBATCH --time=','#BSUB -W ')) for x in draft['script'].splitlines());atomic_json(dest/'run.json',ended)
            if key=='invalid-charge':
                assert ended['status']=='failed' and not (root/'simulation/out.traj').exists() and 'without charge or spin inputs' in (root/'console.log').read_text();negative[key]={'id':draft['id'],'job_id':sent['job_id'],'status':'failed','output_trajectory':False};continue
            assert ended['status']=='succeeded',ended.get('exit');col=act('collect');preview=act('result',name='simulation/magus-receipt.json');obs=[act('result',name='simulation/out.traj',frame=i) for i in range(len(angles))];sim=collect_export(dest,draft,col);checks=check_science(sim,draft,choice['magus_ani'],angles,frames);assert [x['structure']['energy_eV'] for x in obs]==checks['energy_eV'];proof={'choice':choice,'recipe':recipe,'draft':draft,'submitted':sent,'ended':ended,'collection':{k:col[k] for k in ('files','manifest','run')},'previews':{preview['name']:preview},'observations':obs};atomic_json(dest/'report.json',proof);atomic_json(dest/'checks.json',checks);case={'id':draft['id'],'job_id':sent['job_id'],'collected':len(col['files']),**checks};print(family,case,flush=True)
        assert f.submission_count()==3;atomic_json(o.out/'report.json',{'family':family,'transport':'local isolated scheduler; no SSH network connection','setup':active['test'],'binding':choice['magus_ani'],'case':case,'negative':negative})
    finally:
        for r in f.service.store.list('cluster-run'):
            root=Path(r['remote_directory']);d=o.out/r['id'];d.mkdir(exist_ok=True);atomic_json(d/'run.json',r)
            for n in ('console.log','exit.json','queue.err','job.sh'):
                if (root/n).is_file():shutil.copyfile(root/n,d/n)
        f.doCleanups()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('out',type=Path);p.add_argument('--family',required=True,choices=('slurm','lsf'));o=p.parse_args();o.out.mkdir(exist_ok=False);run(o)
