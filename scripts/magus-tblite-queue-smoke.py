"""Exercise native TBLite via isolated scheduler services and verify only transported science assets."""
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
from ase.io import read,write
import yaml

worker=Path(__file__).resolve().parents[1]/'backend/worker';sys.path[:0]=[str(worker),str(worker/'tests')]
from studio_worker.compute.ssh_service import scheduler_profile
from studio_worker.infrastructure.util import atomic_json
from studio_worker.tools.magus_tblite_queue import binding
from test_resource_tools import ResourceToolsTest
from test_cluster_roadmap import IsolatedSchedulerTransport


def check(dest,draft,report,mode,steps,method):
    point=run_path(str(Path(__file__).with_name('magus-tblite-smoke.py')))['point'];q=json.loads((dest/'simulation/tblite-results.json').read_bytes());assert q==report and binding(q['runtime'])==draft['bound_invocation']['version']['magus_tblite'] and (q['method'],q['mode'])==(method,mode)
    a=read(dest/'simulation/out.traj',':');hs=lambda data:sha256(data).hexdigest();assert hs((dest/'simulation/out.traj').read_bytes())==q['trajectory_sha256'];delta=[]
    with ZipFile(dest/'simulation/tblite-batch.zip') as archive:
        files=json.loads(archive.read('files.json'));assert set(archive.namelist())==files.keys()|{'files.json'} and all(hs(archive.read(k))==v for k,v in files.items());assert all(files[x['name']]==x['sha256'] for x in draft['snapshots']);source=read(BytesIO(archive.read('structures.traj')),':',format='traj');assert len(source)==len(a)==len(q['frames'])==2
        for i,(before,end,r) in enumerate(zip(source,a,q['frames'])):
            assert np.array_equal(before.numbers,end.numbers) and np.allclose(before.cell,end.cell);e,f,s=point(end,method);diff=[abs(e-end.info['energy']),float(abs(f-end.info['forces']).max()),float(abs(s-end.info['stress']).max())];assert diff[0]<1e-6 and diff[1]<1e-4 and diff[2]<1e-6;delta.append(diff)
            if mode=='scf':assert np.allclose(before.positions,end.positions)
            else:
                p=f'calcFold/TB/frame-{i:04d}.traj';hist=read(BytesIO(archive.read(p)),':',format='traj');assert files[p]==r['history_sha256'] and len(hist)==r['steps']+1 and len(hist)>1;assert np.allclose(hist[0].positions,before.positions) and np.allclose(hist[-1].positions,end.positions) and np.allclose(hist[-1].get_forces(),end.info['forces']);assert r['force_converged']==(steps>1)
    return {'frames':len(a),'archive_members':len(files),'max_errors':np.max(delta,axis=0).tolist(),'steps':[r.get('steps') for r in q['frames']],'force_converged':[r.get('force_converged') for r in q['frames']]}


def run(o):
    f=ResourceToolsTest();f.setUp();scheduler=IsolatedSchedulerTransport(f.root,o.family);f.scheduler=scheduler;recipe_id='magus-calculate-tblite'
    try:
        svc=f.service;w=f.workspace/'workfile';src=o.local/'inputs';write(w/'structures.traj',read(src/'water.traj',0));shutil.copyfile(src/'water.traj',w/'science.traj');shutil.copyfile(src/'scf-GFN1-xTB-50.yaml',w/'tblite-config.yaml');shutil.copyfile(src/'GFN1-xTB.yaml',w/'tblite.yaml')
        scheduler_profile(svc,{'id':'semi','name':'Local isolated '+o.family,'scheduler':o.family,'queue':'short','environment':{'executables':{'python':sys.executable}},'limits':{'cpus':2,'gpus':0,'memory_mb':2048},'remote_root':str(f.root/'runs'),'read_roots':[str(f.root)]});proj=svc.store.get('project','research');proj['policy'].update(clusters=['semi'],max_seconds=120);svc.register_project(proj)
        recipe=next(r for r in f.call('list',f.source)['magus_recipes'] if r['id']==recipe_id);plan=f.call('plan',{**f.source,'request_id':'review-tblite','route':'custom','manifest':recipe,'project_id':'research','cluster_id':'semi','environment_id':'cluster:semi'});f.start(plan);activated=run_path(str(Path(__file__).with_name('magus-queue-smoke.py')))['wait_for_test_allocation'](f,plan);assert activated['status']=='active',activated.get('message');svc.register_project({'id':'tb-science','name':'Two periodic water cells','policy':{**proj['policy'],'engines':['private.'+recipe_id]}});choice,=f.call('list',f.source)['magus_jobs'];assert choice['project_id']=='tb-science' and choice['magus_tblite']['version']=='0.8.0';rows=[]
        for mode,steps,method in [('scf',50,'GFN1-xTB' if o.family=='lsf' else 'GFN2-xTB'),('relax',50,'GFN2-xTB'),('relax',1,'GFN2-xTB')]:
            key=f'{mode}-{steps}';config=key+'.yaml';cfg=yaml.safe_load((src/f'{mode}-{method}-{steps}.yaml').read_bytes());cfg['MainCalculator']['pressure']=2;(w/config).write_text(yaml.safe_dump(cfg));shutil.copyfile(src/(method+'.yaml'),w/(method+'.yaml'))
            inputs={'config':str(w/config),'structures':str(w/'science.traj'),'template-TB-tblite':str(w/(method+'.yaml'))};spec={**f.source,**{k:choice[k] for k in ('activation_id','project_id','environment_id','cluster_id')},'request_id':'tb-science-'+key,'name':key+' · TBLite','resources':{'cpus':1,'gpus':0,'memory_mb':512},'inputs':inputs,'parameters':{'mode':mode},'max_seconds':100};draft=f.call('magus-job',spec);dest=o.output/key;dest.mkdir();atomic_json(dest/'draft.json',draft);act=lambda action,**kw:f.call('magus-job-action',{**f.source,'run_id':draft['id'],'action':action,**kw});submitted=act('submit');assert submitted['job_id']==act('submit')['job_id'];scheduler.finish(submitted['job_id'],Path(draft['remote_directory']));ended=act('status');assert ended['status']=='succeeded',ended.get('exit');col=act('collect');preview=act('result',name='simulation/magus-receipt.json');obs=[act('result',name='simulation/out.traj',frame=i) for i in range(2)];q=json.loads(preview['text'])['output_validation']['tblite'];export=dest/'collected';export.mkdir()
            for asset in col['files']:
                name=asset['name'];m=next(x for x in col['manifest']['files'] if x['name']==name);p=export/name;assert asset['run_id']==draft['id'] and p.resolve().is_relative_to(export.resolve());p.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(asset['path'],p);assert sha256(p.read_bytes()).hexdigest()==asset['sha256']==m['sha256']
            checked=check(export,draft,q,mode,steps,method);assert not any(line.startswith(('#SBATCH --time=','#BSUB -W ')) for line in draft['script'].splitlines());rows.append({'job_id':submitted['job_id'],'run_id':ended['id'],'method':method,'mode':mode,**checked});atomic_json(dest/'report.json',{'recipe':recipe,'choice':choice,'draft':draft,'submitted':submitted,'ended':ended,'collection':{k:col[k] for k in ('files','manifest','run')},'previews':{preview['name']:preview},'observations':obs,'tblite':q,'checks':checked})
        assert f.submission_count()==4;atomic_json(o.output/'report.json',{'family':o.family,'setup':activated['test'],'binding':choice['magus_tblite'],'cases':rows});print(o.family,rows)
    finally:
        for r in f.service.store.list('cluster-run'):
            d=Path(r['remote_directory']);target=o.output/r['id'];target.mkdir();atomic_json(target/'run.json',r)
            for name in ('console.log','validation.stderr','queue.err','exit.json'):
                if (d/name).is_file():shutil.copyfile(d/name,target/name)
        f.doCleanups()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('output',type=Path);p.add_argument('--local',required=True,type=Path);p.add_argument('--family',choices=('slurm','lsf'),required=True);o=p.parse_args();o.output.mkdir(exist_ok=False);run(o)
