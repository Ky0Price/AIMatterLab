"""Test independent resource jobs on isolated Slurm/LSF transports, using real MAGUS/libxtb in allocated Python."""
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
from ase.io import read,write
import yaml

worker=Path(__file__).resolve().parents[1]/'backend/worker'
sys.path[:0]=[str(worker),str(worker/'tests')]
from studio_worker.compute.ssh_service import scheduler_profile
from studio_worker.infrastructure.util import atomic_json
from studio_worker.tools.magus_tblite_queue import binding
from test_resource_tools import ResourceToolsTest
from test_cluster_roadmap import IsolatedSchedulerTransport


def verify(export,draft,mode,steps,method,solvent):
    sim=export/'simulation';load=lambda n:json.loads((sim/n).read_bytes());hash_bytes=lambda b:sha256(b).hexdigest()
    receipt=load('magus-receipt.json');q=load('xtb-results.json');checked=receipt['output_validation']
    assert receipt['function']=='calculate' and receipt['native_exit_code']==0 and receipt['status']=='passed' and receipt['argv']==['calculate','structures.traj','-i','config.yaml','--mode',mode]
    assert receipt['source_commit']=='eff10ec6c1edf641b57fc320883f01ae21b51e5c' and checked['xtb']==q and checked['frames']==2 and checked['status']=='passed'
    assert (q['calculator'],q['stage'],q['mode'],q['method'],q['options']['solvent'])==('xtb','XTB',mode,method,solvent)
    assert binding(q['runtime'],'xtb')==draft['bound_invocation']['version']['magus_xtb']==receipt['magus_xtb'];assert q['stress_status']=='not_applicable_nonperiodic'
    for n in ('out.traj','xtb-results.json','xtb-batch.zip','magus-frames.jsonl'):assert hash_bytes((sim/n).read_bytes())==checked['artifacts'][n]['sha256']
    assert q['trajectory_sha256']==checked['artifacts']['out.traj']['sha256'];traj=read(sim/'out.traj',':');point=run_path(str(Path(__file__).with_name('magus-xtb-smoke.py')))['point'];errors=[]
    with ZipFile(sim/'xtb-batch.zip') as z:
        hashes=json.loads(z.read('files.json'));members={'config.yaml','inputFold/XTB/xtb.yaml','structures.traj','xtb-results.json'}
        if mode=='relax':members.update(f'calcFold/XTB/frame-{i:04d}.{ext}' for i in range(2) for ext in ('traj','log'))
        assert set(hashes)==members and len(z.namelist())==len(members)+1 and set(z.namelist())==members|{'files.json'} and all(hash_bytes(z.read(n))==h for n,h in hashes.items());assert all(hashes[s['name']]==s['sha256'] for s in draft['snapshots'])
        assert [hashes[n] for n in ('config.yaml','structures.traj','inputFold/XTB/xtb.yaml','xtb-results.json')]==[q['config_sha256'],q['input_sha256'],q['template_sha256'],checked['artifacts']['xtb-results.json']['sha256']]
        assert yaml.safe_load(z.read('config.yaml'))['MainCalculator']['maxStep']==steps and yaml.safe_load(z.read('inputFold/XTB/xtb.yaml')).items()<=q['options'].items();before=read(BytesIO(z.read('structures.traj')),':',format='traj')
        assert len(before)==len(traj)==len(q['frames'])==2
        for i,(a,b,r) in enumerate(zip(before,traj,q['frames'])):
            assert a.get_chemical_symbols()==b.get_chemical_symbols()==['O','H'] and not b.pbc.any() and np.array_equal(a.cell,b.cell);assert r['frame']==i and (r['charge_e'],r['unpaired_electrons'])==((0,1) if i==0 else (-1,0));assert np.array_equal(a.get_initial_charges(),b.get_initial_charges()) and np.array_equal(a.get_initial_magnetic_moments(),b.get_initial_magnetic_moments()) and 'stress' not in b.info and r['stress_eV_A3'] is None
            e,f,_=point(b,q['options']);de=abs(e-b.info['energy']);df=float(abs(f-b.info['forces']).max());assert de<1e-5 and df<1e-4 and abs(e-r['energy_eV'])<1e-5 and abs(np.linalg.norm(f,axis=1).max()-r['max_force_eV_A'])<1e-4;errors.append([de,df]);assert (b.info['energy']<0)
            if mode=='scf':assert np.array_equal(a.positions,b.positions)
            else:
                name=f'calcFold/XTB/frame-{i:04d}';hist=read(BytesIO(z.read(name+'.traj')),':',format='traj');assert hashes[name+'.traj']==r['history_sha256'] and z.read(name+'.log').strip() and 1<len(hist)==r['steps']+1<=steps+1
                assert np.allclose(a.positions,hist[0].positions) and np.allclose(b.positions,hist[-1].positions) and abs(hist[-1].get_potential_energy()-e)<1e-5 and np.allclose(hist[-1].get_forces(),f,atol=1e-4,rtol=0);assert (np.linalg.norm(f,axis=1).max()<.015)==r['force_converged']==(steps>1)
    return {'frames':len(traj),'archive_members':len(hashes),'energy_eV':[r['energy_eV'] for r in q['frames']],'fmax_eV_A':[r['max_force_eV_A'] for r in q['frames']],'steps':[r.get('steps') for r in q['frames']],'met_force_criterion':[r.get('force_converged') for r in q['frames']],'max_E_F_errors':np.max(errors,axis=0).tolist()}


def run(o):
    f=ResourceToolsTest();f.setUp();sched=IsolatedSchedulerTransport(f.root,o.family);f.scheduler=sched;recipe_id='magus-calculate-xtb'
    try:
        svc=f.service;w=f.workspace/'workfile';save=lambda n,v:(w/n).write_text(yaml.safe_dump(v));cfg={'symbols':['O','H'],'formula':[1,1],'MainCalculator':{'calculator':'xtb','jobPrefix':'XTB','mode':'serial','maxStep':35,'eps':.015,'relaxLattice':False,'maxMove':.08}}
        a=Atoms('OH',positions=[[4,4,4],[5.18,4.1,4]],cell=[10,10,10],pbc=False);a.set_initial_magnetic_moments([1.,0.]);a.info.update(energy=901.,forces=np.full((2,3),800.),stress=np.full(6,700.),enthalpy=100.);b=a.copy();b.set_initial_charges([-1.,0.]);b.set_initial_magnetic_moments([0.,0.]);write(w/'molecule.traj',a);write(w/'hydroxyl.traj',[a,b]);p=a.copy();p.pbc=True;write(w/'periodic.traj',p);save('xtb-config.yaml',cfg);save('xtb.yaml',{'method':'GFN1-xTB','accuracy':.05})
        scheduler_profile(svc,{'id':'xt','name':'Isolated '+o.family,'scheduler':o.family,'queue':'short','environment':{'executables':{'python':sys.executable}},'limits':{'cpus':2,'gpus':0,'memory_mb':2048},'remote_root':str(f.root/'runs'),'read_roots':[str(f.root)]});project=svc.store.get('project','research');project['policy'].update(clusters=['xt'],max_seconds=120);svc.register_project(project)
        recipe=next(r for r in f.call('list',f.source)['magus_recipes'] if r['id']==recipe_id);plan=f.call('plan',{**f.source,'request_id':'review-xtb','route':'custom','manifest':recipe,'project_id':'research','cluster_id':'xt','environment_id':'cluster:xt'});f.start(plan);active=run_path(str(Path(__file__).with_name('magus-queue-smoke.py')))['wait_for_test_allocation'](f,plan);assert active['status']=='active',active.get('message');svc.register_project({'id':'hydroxyl','name':'Hydroxyl radical and hydroxide','policy':{**project['policy'],'engines':['private.'+recipe_id]}});choice,=f.call('list',f.source)['magus_jobs'];assert choice['project_id']=='hydroxyl' and choice['magus_xtb']['version']=='22.1' and 'magus_tblite' not in choice
        cases=[];negative=None
        for key,mode,steps,solvent in [('vacuum','scf',35,'None'),('solvent','scf',35,'water'),('optimized','relax',35,'None'),('limited','relax',1,'None'),('invalid-periodic','scf',35,'None')]:
            method='GFN2-xTB';dest=o.output/key;dest.mkdir();save(key+'.yaml',{**cfg,'MainCalculator':{**cfg['MainCalculator'],'maxStep':steps}});save(key+'-xtb.yaml',{'method':method,'accuracy':.05,'solvent':solvent});spec={**f.source,**{k:choice[k] for k in ('activation_id','project_id','cluster_id','environment_id')},'request_id':'hydroxyl-'+key,'name':key+' · xTB','inputs':{'config':str(w/(key+'.yaml')),'structures':str(w/('periodic.traj' if key=='invalid-periodic' else 'hydroxyl.traj')),'template-XTB-xtb':str(w/(key+'-xtb.yaml'))},'resources':{'cpus':1,'gpus':0,'memory_mb':512},'parameters':{'mode':mode},'max_seconds':90};draft=f.call('magus-job',spec);act=lambda action,**kw:f.call('magus-job-action',{**f.source,'run_id':draft['id'],'action':action,**kw});sent=act('submit');assert act('submit')['job_id']==sent['job_id'];sched.finish(sent['job_id'],Path(draft['remote_directory']));ended=act('status');target=Path(draft['remote_directory']);assert not any(line.startswith(('#SBATCH --time=','#BSUB -W ')) for line in draft['script'].splitlines())
            if key=='invalid-periodic':
                assert ended['status']=='failed' and not (target/'simulation/out.traj').exists();logs=(target/'console.log').read_text();assert 'Use nonperiodic molecules for xtb' in logs;negative={'job_id':sent['job_id'],'run_id':draft['id'],'status':'failed','reason':'Rejected PBC before scientific invocation; no out.traj'};atomic_json(dest/'report.json',negative);continue
            assert ended['status']=='succeeded',ended.get('exit');col=act('collect');preview=act('result',name='simulation/magus-receipt.json');obs=[act('result',name='simulation/out.traj',frame=i) for i in range(2)];m=col['manifest'];assets={a['id']:a for a in col['files']};export=dest/'collected';export.mkdir();atomic_json(export/'transfer.json',m);assert m['run_id']==draft['id'] and m['project_id']=='hydroxyl' and len(assets)==len(m['files'])
            for item in m['files']:
                asset=assets[item['artifact_id']];assert asset['run_id']==draft['id'] and asset['project_id']==m['project_id'] and asset['name']==item['name'];path=export/asset['name'];assert path.resolve().is_relative_to(export.resolve());path.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(asset['path'],path);assert sha256(path.read_bytes()).hexdigest()==asset['sha256']==item['sha256']
            evidence={'draft':draft,'submitted':sent,'ended':ended,'choice':choice,'recipe':recipe,'collection':{k:col[k] for k in ('files','manifest','run')},'previews':{preview['name']:preview},'observations':obs};atomic_json(dest/'report.json',evidence);checks=verify(export,draft,mode,steps,method,solvent);cases.append({'key':key,'job_id':sent['job_id'],'run_id':draft['id'],**checks});atomic_json(dest/'checks.json',checks);print(o.family,key,cases[-1],flush=True)
        assert f.submission_count()==6 and negative and all(abs(x-y)>.01 for x,y in zip(cases[0]['energy_eV'],cases[1]['energy_eV']));atomic_json(o.output/'report.json',{'family':o.family,'setup':active['test'],'binding':choice['magus_xtb'],'cases':cases,'negative':negative})
    finally:
        for r in f.service.store.list('cluster-run'):
            src=Path(r['remote_directory']);d=o.output/r['id'];d.mkdir();atomic_json(d/'run.json',r)
            for name in ('console.log','validation.stderr','queue.err','exit.json'):
                if (src/name).is_file():shutil.copyfile(src/name,d/name)
        f.doCleanups()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('output',type=Path);p.add_argument('--family',required=True,choices=('slurm','lsf'));o=p.parse_args();o.output.mkdir(exist_ok=False);run(o)
