"""Exercise independent native search on an isolated scheduler and re-read only transferred files."""
import argparse
import json
import shutil
import sys
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile

import numpy as np
import yaml
from ase.build import niggli_reduce
from ase.io import read
from ase.units import GPa

worker = Path(__file__).resolve().parents[1]/'backend/worker'
sys.path[:0] = [str(worker), str(worker/'tests')]
from studio_worker.compute.ssh_service import scheduler_profile
from studio_worker.infrastructure.util import atomic_json
from studio_worker.tools.magus_tblite_queue import binding
from test_cluster_roadmap import IsolatedSchedulerTransport
from test_resource_tools import ResourceToolsTest


def verify(export, draft):
    sim = export/'simulation'
    q = json.loads((sim/'tblite-search.json').read_bytes())
    receipt = json.loads((sim/'magus-receipt.json').read_bytes())
    assert receipt['source_commit']=='eff10ec6c1edf641b57fc320883f01ae21b51e5c' and receipt['status']=='passed' and receipt['native_exit_code']==0
    assert receipt['argv']==['search','-i','config.yaml'] and receipt['output_validation']['tblite_search']==q
    assert binding(q['runtime'])==receipt['magus_tblite']==draft['bound_invocation']['version']['magus_tblite']
    assert q['mode']=='tblite-search' and len(q['generations'])==2
    point = run_path(str(Path(__file__).with_name('magus-tblite-smoke.py')))['point']
    H=lambda data:sha256(data).hexdigest()
    def geometry(a,b):
        assert np.array_equal(a.numbers,b.numbers) and np.all(a.pbc) and np.all(b.pbc) and np.allclose(a.cell,b.cell,atol=1e-9,rtol=0)
        delta=a.get_scaled_positions()-b.get_scaled_positions();assert np.abs((delta-np.rint(delta))@a.cell).max()<1e-8
    for name in ('final-generation.traj','tblite-search-files.zip','tblite-search.json'):
        assert H((sim/name).read_bytes())==receipt['output_validation']['artifacts'][name]['sha256']
    errors=[];best=[];energies={};parents=set();used_parents=[];counts=[]
    with ZipFile(sim/'tblite-search-files.zip') as z:
        files=json.loads(z.read('files.json'));assert len(z.namelist())==len(files)+1 and set(z.namelist())==files.keys()|{'files.json'} and all(H(z.read(k))==v for k,v in files.items())
        assert q['files'].items()<=files.items() and all(files[s['name']]==s['sha256'] for s in draft['snapshots']) and files['tblite-search.json']==H((sim/'tblite-search.json').read_bytes())
        assert q['final_sha256']==H((sim/'final-generation.traj').read_bytes())==files['results/gen2.traj'];cfg=yaml.safe_load(z.read('config.yaml'));assert yaml.safe_load(z.read('inputFold/TB/tblite.yaml'))==q['options'];assert q['pressure_GPa']==cfg['MainCalculator']['pressure'] and q['force_threshold_eV_A']==cfg['MainCalculator']['eps']
        trajectory=lambda name:read(BytesIO(z.read(name)),':',format='traj')
        for n,g in enumerate(q['generations'],1):
            init=trajectory(f'results/init{n}.traj');raw=trajectory(f'results/raw{n}.traj');rows=g['candidates'];assert len(rows)==len(init)==len(raw);conv=0
            for a,b,c in zip(init,raw,rows):
                k=c['id'];assert k==a.info['identity']==b.info['identity'] and (a.info.get('parents') or [])==c['parents'] and set(c['parents'])<=parents
                if c['parents']:used_parents.append([k,c['parents']])
                hist=trajectory(c['history']);assert len(hist)==c['steps']+1 and len(z.read(c['history'].removesuffix('.traj')+'.log'))>0;niggli_reduce(a);geometry(a,hist[0]);geometry(b,hist[-1]);assert np.allclose(b.info['forces'],hist[-1].get_forces(),rtol=0,atol=1e-8)
                e,f,s=point(b,q['method']);h=(e+q['pressure_GPa']*GPa*b.get_volume())/len(b);fm=np.linalg.norm(f,axis=1).max();err=[abs(e-b.info['energy']),float(np.abs(f-b.info['forces']).max()),float(np.abs(s-b.info['stress']).max())];assert err[0]<1e-5 and err[1]<1e-4 and err[2]<1e-6,err
                assert abs(h-c['enthalpy_eV_atom'])<1e-6 and (fm<q['force_threshold_eV_A'])==c['force_converged'];errors.append(err);energies[k]=h;conv+=int(c['force_converged'])
            stages={s:[a.info['identity'] for a in trajectory(f'results/{s}{n}.traj')] for s in ('gen','good','keep')};assert list(stages.values())==[g['population'],g['good'],g['keep']];ev=json.loads(z.read(f'results/selection{n}.json'));assert ev['complete'] and ev['events']==g['events'];reps={v['identity']:v['representative'] for v in ev['events'] if v['stage']=='good' and v['reason']=='duplicate'};parents=set(stages['keep'])|{reps.get(k,k) for k in stages['gen']};best.append(min(stages['good'],key=energies.__getitem__));counts.append(conv)
        assert used_parents and best==q['best']==[a.info['identity'] for a in trajectory('results/best.traj')]
    return {'candidates':len(errors),'converged_by_generation':counts,'best':best,'parents':used_parents,'archive_members':len(files),'max_E_F_stress_errors':np.max(errors,axis=0).tolist()}


def run(o):
    f=ResourceToolsTest();f.setUp();sched=IsolatedSchedulerTransport(f.root,o.family);f.scheduler=sched
    try:
        svc=f.service;w=f.workspace/'workfile';engine='magus-search-tblite';cfg=yaml.safe_load((o.local/'inputs/search.yaml').read_bytes());template=(o.local/'inputs/tblite.yaml').read_bytes();(w/'tblite.yaml').write_bytes(template);(w/'tblite-search.yaml').write_text(yaml.safe_dump({**cfg,'initSize':2,'numGen':1}));(w/'science-method.yaml').write_bytes(template)
        scheduler_profile(svc,{'id':'tb','name':'Isolated '+o.family,'scheduler':o.family,'queue':'short','environment':{'executables':{'python':sys.executable}},'limits':{'cpus':2,'gpus':0,'memory_mb':2048},'remote_root':str(f.root/'runs'),'read_roots':[str(f.root)]});p=svc.store.get('project','research');p['policy'].update(clusters=['tb'],max_seconds=240);svc.register_project(p)
        recipe=next(r for r in f.call('list',f.source)['magus_recipes'] if r['id']==engine);plan=f.call('plan',{**f.source,'request_id':'review-tb-search','route':'custom','manifest':recipe,'project_id':'research','cluster_id':'tb','environment_id':'cluster:tb'});f.start(plan);active=run_path(str(Path(__file__).with_name('magus-queue-smoke.py')))['wait_for_test_allocation'](f,plan);assert active['status']=='active',active.get('message');svc.register_project({'id':'carbon','name':'Periodic carbon','policy':{**p['policy'],'engines':['private.'+engine]}});choice,=f.call('list',f.source)['magus_jobs'];assert choice['project_id']=='carbon' and choice['magus_tblite']['version']=='0.8.0';cases=[]
        for steps in (35,1):
            dest=o.output/f'steps-{steps}';dest.mkdir();name=f'carbon-{steps}.yaml';(w/name).write_text(yaml.safe_dump({**cfg,'MainCalculator':{**cfg['MainCalculator'],'maxStep':steps}}));fields={k:choice[k] for k in ('activation_id','project_id','environment_id','cluster_id')};spec={**f.source,**fields,'name':f'Carbon search ({steps})','request_id':'carbon-'+str(steps),'inputs':{'config':str(w/name),'template-TB-tblite':str(w/'science-method.yaml')},'parameters':{},'resources':{'cpus':1,'gpus':0,'memory_mb':512},'max_seconds':180}
            draft=f.call('magus-job',spec);act=lambda action,**kw:f.call('magus-job-action',{**f.source,'run_id':draft['id'],'action':action,**kw});sent=act('submit');assert act('submit')['job_id']==sent['job_id'];sched.finish(sent['job_id'],Path(draft['remote_directory']));ended=act('status');assert ended['status']=='succeeded',ended.get('exit');col=act('collect');preview=act('result',name='simulation/magus-receipt.json');obs=[act('result',name='simulation/final-generation.traj',frame=0)];export=dest/'collected';export.mkdir();m=col['manifest'];assets={a['id']:a for a in col['files']};assert m['run_id']==draft['id'] and len(assets)==len(m['files']);atomic_json(export/'transfer.json',m)
            for item in m['files']:
                a=assets[item['artifact_id']];assert a['project_id']=='carbon' and a['run_id']==draft['id'] and a['name']==item['name'];target=export/a['name'];assert target.resolve().is_relative_to(export.resolve());target.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(a['path'],target);assert sha256(target.read_bytes()).hexdigest()==item['sha256']==a['sha256']
            evidence={'draft':draft,'submitted':sent,'ended':ended,'choice':choice,'recipe':recipe,'collection':{k:col[k] for k in ('files','manifest','run')},'previews':{preview['name']:preview},'observations':obs};atomic_json(dest/'report.json',evidence);checks=verify(export,draft);assert not any(l.startswith(('#SBATCH --time=','#BSUB -W ')) for l in draft['script'].splitlines());cases.append({'job_id':sent['job_id'],'run_id':draft['id'],'max_steps':steps,**checks});atomic_json(dest/'checks.json',checks);print(o.family,steps,cases[-1],flush=True)
        assert f.submission_count()==3;atomic_json(o.output/'report.json',{'setup':active['test'],'family':o.family,'cases':cases,'binding':choice['magus_tblite']})
    finally:
        for r in f.service.store.list('cluster-run'):
            src=Path(r['remote_directory']);d=o.output/r['id'];d.mkdir();atomic_json(d/'run.json',r)
            for name in ('console.log','validation.stderr','queue.err','exit.json','simulation/log.txt'):
                if (src/name).is_file():shutil.copyfile(src/name,d/Path(name).name)
        f.doCleanups()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('output',type=Path);p.add_argument('--local',type=Path,required=True);p.add_argument('--family',choices=['slurm','lsf'],required=True);o=p.parse_args();o.output.mkdir(exist_ok=False);run(o)
