"""Workstation-level test of pinned MAGUS with a real project-selected MatterSim checkpoint."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import shutil
import sys
import time

import numpy as np
import yaml
from ase.build import bulk
from ase.io import read,write
from ase.units import GPa

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker'))
from studio_worker.compute.service import Service
from studio_worker.transport.routes import dispatch
from studio_worker.infrastructure.util import atomic_json


def verify(q,root,model):
    from mattersim.forcefield.potential import MatterSimCalculator
    # A separately loaded checkpoint on CPU, with no MAGUS instance or GPU kernel reuse.
    calc=MatterSimCalculator.from_checkpoint(str(model),device='cpu',load_training_state=False);frames=read(root/'out.traj',':');assert len(frames)==len(q['frames'])==3;rows=[]
    def e(a):a.calc=calc;return float(a.get_potential_energy())
    for a,v in zip(frames,q['frames']):
        energy=e(a);force=a.get_forces();stress=a.get_stress();err=[abs(energy-v['energy_eV']),float(np.abs(force-np.asarray(a.info['forces'])).max()),float(np.abs(stress-v['stress_eV_A3']).max())];assert err[0]<3e-5 and err[1]<5e-5 and err[2]<5e-6,err
        assert abs((energy+q['pressure_GPa']*GPa*a.get_volume())/len(a)-v['enthalpy_eV_atom'])<2e-5;rows.append(err)
    a=frames[0];delta=.002;ex=[];normal=[];shear=[]
    for sign in (-1,1):
        b=a.copy();b.positions[0,0]+=sign*delta;ex.append(e(b));b=a.copy();strain=np.eye(3);strain[0,0]+=sign*delta;b.set_cell(a.cell.array@strain,scale_atoms=True);normal.append(e(b));b=a.copy();strain=np.eye(3);strain[1,2]=strain[2,1]=sign*delta/2;b.set_cell(a.cell.array@strain,scale_atoms=True);shear.append(e(b))
    physical=[float(np.asarray(a.info['forces'])[0,0]),*np.array(q['frames'][0]['stress_eV_A3'])[[0,3]].tolist()];fd=[-(ex[1]-ex[0])/(2*delta),(normal[1]-normal[0])/(2*delta*a.get_volume()),(shear[1]-shear[0])/(2*delta*a.get_volume())];assert abs(fd[0]-physical[0])<.005 and np.abs(np.array(fd[1:])-physical[1:]).max()<.0003 and min(abs(x) for x in physical)>.002,(fd,physical)
    assert np.allclose(q['frames'][1]['energy_eV'],q['frames'][0]['energy_eV'],rtol=0,atol=2e-5) and np.allclose(np.asarray(frames[0].info['forces'])[::-1],frames[1].info['forces'],rtol=0,atol=3e-5) and abs(q['frames'][2]['energy_eV']-q['frames'][0]['energy_eV'])>.001
    return {'cpu_reference_errors_E_F_stress':rows,'cpu_reference_device':str(next(calc.potential.model.parameters()).device),'fd_step':delta,'finite_difference_Fx_sigmaXX_sigmaYZ':fd,'native_Fx_sigmaXX_sigmaYZ':physical,'permuted_frame':1,'strained_frame':2}


def run(o):
    w=o.output/'inputs';w.mkdir();svc=Service(o.output/'worker',schedule=False)
    try:
        dec=json.loads(o.declaration.read_text(encoding='utf-8-sig'));env=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'Fixed MatterSim on assigned GPU','python':sys.executable,'source_root':str(o.repo),'magus_source':{k:dec[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id'];svc.register_project({'id':'silicon','name':'Silicon GPU single points','policy':{'engines':['magus.calculate'],'environments':[env],'gpus':[0],'input_roots':[str(w)],'max_seconds':180}})
        stage='MS';model='inputFold/MS/msim_pot.pth';a=bulk('Si','diamond',a=5.4);a.positions[0]+=[.06,.014,-.01];b=a[::-1];c=a.copy();cell=a.cell.array.copy();cell[:,0]*=1.04;c.set_cell(cell,scale_atoms=True);a.info.update(energy=222.,forces=np.full((2,3),33.),stress=np.full(6,44.),enthalpy=55.);write(w/'silicon.traj',[a,b,c]);shutil.copyfile(o.model,w/'checkpoint.pth');(w/'settings.yaml').write_text(yaml.safe_dump({'potFile':model}));cfg={'symbols':['Si'],'formula':[1],'MainCalculator':{'calculator':'mattersim-noselect','jobPrefix':stage,'mode':'serial','pressure':4}};(w/'config.yaml').write_text(yaml.safe_dump(cfg));spec={'engine':'magus.calculate','gpu':0,'project_id':'silicon','environment_id':env,'idempotency_key':'gpu-single-point','max_seconds':180,'parameters':{'mode':'scf'},'inputs':{'config.yaml':str(w/'config.yaml'),'structures.traj':str(w/'silicon.traj'),model:str(w/'checkpoint.pth'),'inputFold/MS/mattersim_setting.yaml':str(w/'settings.yaml')}}
        try:svc.prepare({**spec,'gpu':1,'idempotency_key':'unapproved-gpu'})
        except PermissionError as exc:assert 'GPU' in str(exc);denied=str(exc)
        else:raise AssertionError('Unauthorized device was not rejected')
        draft=svc.prepare(spec);rid=draft['id'];atomic_json(o.output/'draft.json',draft);ready=svc.validate(rid);assert ready['status']=='ready',ready['validation'];dispatch(svc,'POST','/api/run/submit',{'run_id':rid});deadline=time.monotonic()+200
        while time.monotonic()<deadline:
            svc.tick();r=svc.store.run(rid)
            if r['status'] in ('succeeded','failed','cancelled'):break
            time.sleep(.2)
        atomic_json(o.output/'run.json',r);assert r['status']=='succeeded',(rid,r.get('error'),r.get('exit'),r.get('output_validation'));q=r['output_validation']['mattersim'];root=Path(r['directory'])/'results';assets=svc.collect(rid,['out.traj','mattersim-results.json','mattersim-loaded.json']);hs={a['name']:a['sha256'] for a in assets['artifacts'] if a['hash_status']=='snapshot'};assert len(hs)==3 and all(sha256((root/n).read_bytes()).hexdigest()==v for n,v in hs.items()) and hs['out.traj']==q['output_sha256'];assert sha256(o.model.read_bytes()).hexdigest()==q['model_sha256']==q['sha256'] and q['gpu_id']==0 and q['device']=='cuda:0';atomic_json(o.output/'collection.json',assets);checks=verify(q,root,o.model);negative={'unauthorized_gpu':denied}
        for key in ['missing-potFile','cache-name','nonperiodic']:
            changed={**spec,'idempotency_key':key,'inputs':dict(spec['inputs'])}
            if key=='nonperiodic':p=a.copy();p.pbc=False;write(w/'invalid.traj',p);changed['inputs']['structures.traj']=str(w/'invalid.traj')
            else:(w/(key+'.yaml')).write_text('{}' if key=='missing-potFile' else 'potFile: mattersim-v1.0.0-1M.pth');changed['inputs']['inputFold/MS/mattersim_setting.yaml']=str(w/(key+'.yaml'))
            d=svc.prepare(changed);bad=svc.validate(d['id']);assert bad['validation']['status']=='failed' and not bad.get('exit');negative[key]=bad['validation'].get('message') or bad['validation'].get('output')
        atomic_json(o.output/'report.json',{'run_id':rid,'env':env,'checkpoint_sha256':q['sha256'],'gpu':q['gpu_name'],'runtime':q['runtime'],'frames':q['frames'],'loaded':json.loads((root/'mattersim-loaded.json').read_bytes()),'checks':checks,'negative':negative});print(rid,q['gpu_name'],checks,flush=True)
    finally:svc.close();svc.store.db.close()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('output',type=Path);p.add_argument('--declaration',type=Path,required=True);p.add_argument('--repo',type=Path,required=True);p.add_argument('--model',type=Path,required=True);o=p.parse_args();o.output.mkdir(exist_ok=False);run(o)
