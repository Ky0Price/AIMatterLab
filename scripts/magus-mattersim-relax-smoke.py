"""Check native fixed/variable-cell GPU relaxation from collected trajectories and a separately loaded CPU checkpoint."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import shutil
import sys
import time

import numpy as np
import yaml
from ase.io import read,write
from ase.build import bulk
from ase.units import GPa
from scipy.linalg import logm,expm,expm_frechet

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker'))
from studio_worker.compute.service import Service
from studio_worker.transport.routes import dispatch
from studio_worker.infrastructure.util import atomic_json


def generalized_norm(a,origin,force,stress,p):
    from ase.stress import voigt_6_to_full_3x3_stress
    # F = cell.T @ inv(cell0.T). Pull the virial back to log(F) via the Frechet derivative of exp.
    D=np.linalg.solve(origin,a.cell.array).T;A=logm(D);w=-a.get_volume()*(voigt_6_to_full_3x3_stress(stress)+p*GPa*np.eye(3));pull=w@np.linalg.inv(D.T);cell=np.empty((3,3))
    for i in range(3):
        for j in range(3):
            basis=np.zeros((3,3));basis[i,j]=1;cell[i,j]=np.sum(pull*expm_frechet(A,basis,compute_expm=False))/len(a)
    return np.linalg.norm(np.vstack([force@D,cell]),axis=1).max()


def verify(root,q,model):
    from mattersim.forcefield.potential import MatterSimCalculator
    cpu=MatterSimCalculator.from_checkpoint(str(model),device='cpu',load_training_state=False);assert str(next(cpu.potential.model.parameters()).device)=='cpu';variable=q['variable_cell'];p=q['pressure_GPa'];rows=[];errs=[];logs_err=[];trajectories=[]
    for v in q['frames']:
        hist=read(root/v['history'],':');log=(root/v['history']).with_suffix('.log').read_text().splitlines();points=[l.split() for l in log if l.strip().startswith('ObservedOptimizer:')];assert len(points)==len(hist)==v['steps']+1;origin=hist[0].cell.array;f0=hist[0].get_scaled_positions(wrap=False)
        for i,(a,line) in enumerate(zip(hist,points)):
            e,f,s=a.get_potential_energy(),a.get_forces(),a.get_stress();b=a.copy();b.calc=cpu;ec=b.get_potential_energy();fc=b.get_forces();sc=b.get_stress();err=[abs(float(e)-float(ec)),float(np.abs(f-fc).max()),float(np.abs(s-sc).max())];errs.append(err);assert err[0]<4e-5 and err[1]<5e-5 and err[2]<5e-6,err
            norm=generalized_norm(b,origin,fc,sc,p) if variable else np.linalg.norm(fc,axis=1).max();actual=float(line[-1]);logs_err.append(abs(norm-actual));assert int(line[1])==i and abs(actual-norm)<.0002 and abs(float(line[-2])-(e+(p*GPa*a.get_volume() if variable else 0)))<.0001,(line,i,e,norm)
            if i==0:norm0=norm
        assert abs(norm-v['optimizer_fmax'])<.0002 and v['converged']==(norm<v['force_threshold_eV_A']);assert v['converged'] or v['steps']==v['max_steps'];res=sc.copy()/GPa;res[:3]+=p;assert abs(float(np.abs(res).max())-v['max_stress_residual_GPa'])<.001
        rel_v=hist[-1].get_volume()/hist[0].get_volume()-1;assert (np.array_equal(hist[0].cell.array,hist[-1].cell.array))== (not variable);assert not variable or abs(rel_v)>.00005
        shift=hist[-1].get_scaled_positions(wrap=False)-f0;shift-=np.rint(shift);motion=float(np.linalg.norm(shift@hist[-1].cell.array,axis=1).max());rows.append({'frame':v['frame'],'steps':v['steps'],'converged':v['converged'],'initial_optimizer_fmax':float(norm0),'final_optimizer_fmax':float(norm),'max_atomic_force_eV_A':v['max_force_eV_A'],'max_residual_GPa':v['max_stress_residual_GPa'],'delta_V_percent':100*rel_v,'nonaffine_motion_A':motion});trajectories.append(len(hist))
    return {'observations':rows,'history_states':sum(trajectories),'max_cpu_E_F_stress_errors':np.max(errs,axis=0).tolist(),'max_cpu_optimizer_norm_vs_log':float(max(logs_err))}


def run(o):
    w=o.output/'inputs';w.mkdir();svc=Service(o.output/'worker',schedule=False);records=[]
    try:
        dec=json.loads(o.declaration.read_text(encoding='utf-8-sig'));env=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'MatterSim relaxation','python':sys.executable,'source_root':str(o.repo),'magus_source':{k:dec[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id'];svc.register_project({'id':'relaxation','name':'Silicon GPU cell relaxation','policy':{'engines':['magus.calculate'],'environments':[env],'gpus':[0],'input_roots':[str(w)],'max_seconds':180}})
        a=bulk('Si','diamond',a=5.65);b=a.copy();b.positions[0]+=[.09,.018,-.028];b.info.update(energy=77.,forces=np.ones((2,3)),stress=np.ones(6),enthalpy=42.);write(w/'initial.traj',[a,b]);shutil.copyfile(o.model,w/'checkpoint.pth');model='inputFold/MS/msim_pot.pth';(w/'settings.yaml').write_text('potFile: '+model+'\n')
        cases=[('fixed',False,40),('variable',True,55),('variable-one',True,1)]
        if o.fixed_evidence:
            # Recheck a completed fixed-cell case; do not submit an equivalent scientific job again.
            r=json.loads((o.fixed_evidence/'run.json').read_bytes());q=r['output_validation']['mattersim'];assert r['status']=='succeeded' and q['mode']=='relax' and not q['variable_cell'] and q['pressure_GPa']==4 and q['sha256']==sha256(o.model.read_bytes()).hexdigest() and all(v['max_steps']==40 for v in q['frames']);root=Path(r['directory'])/'results';col=json.loads((o.fixed_evidence/'collection.json').read_bytes());assert all(sha256((root/v['name']).read_bytes()).hexdigest()==v['sha256'] for v in col['artifacts'] if v['hash_status']=='snapshot');row={'case':'fixed','run_id':r['id'],'gpu':q['gpu_name'],'original_evidence':str(o.fixed_evidence),**verify(root,q,o.model)};assert all(s['converged'] for s in row['observations']);records.append(row);atomic_json(o.output/'fixed-rechecked.json',row);cases=cases[1:]
        for name,cell,steps in cases:
            d=o.output/name;d.mkdir();cfg={'symbols':['Si'],'formula':[1],'MainCalculator':{'calculator':'mattersim-noselect','jobPrefix':'MS','mode':'serial','pressure':4,'eps':.018,'maxMove':.08,'maxStep':steps,'relaxLattice':cell}};(w/(name+'.yaml')).write_text(yaml.safe_dump(cfg));spec={'engine':'magus.calculate','gpu':0,'project_id':'relaxation','environment_id':env,'idempotency_key':name,'max_seconds':180,'parameters':{'mode':'relax'},'inputs':{'config.yaml':str(w/(name+'.yaml')),'structures.traj':str(w/'initial.traj'),model:str(w/'checkpoint.pth'),'inputFold/MS/mattersim_setting.yaml':str(w/'settings.yaml')}};draft=svc.prepare(spec);rid=draft['id'];ready=svc.validate(rid);assert ready['status']=='ready',ready['validation'];dispatch(svc,'POST','/api/run/submit',{'run_id':rid});deadline=time.monotonic()+190
            while time.monotonic()<deadline:
                svc.tick();r=svc.store.run(rid)
                if r['status'] in ('succeeded','failed','cancelled'):break
                time.sleep(.25)
            atomic_json(d/'run.json',r);assert r['status']=='succeeded',(r['id'],r.get('error'),r.get('exit'),r.get('output_validation'));q=r['output_validation']['mattersim'];assert q['mode']=='relax' and q['variable_cell']==cell and q['pressure_GPa']==4 and q['sha256']==sha256(o.model.read_bytes()).hexdigest() and q['device']=='cuda:0' and q['gpu_id']==0;names=[*q['files'],'out.traj','mattersim-results.json','mattersim-loaded.json'];col=svc.collect(rid,names);hs={a['name']:a['sha256'] for a in col['artifacts'] if a['hash_status']=='snapshot'};root=Path(r['directory'])/'results';assert set(names)==hs.keys() and all(sha256((root/n).read_bytes()).hexdigest()==v for n,v in hs.items());atomic_json(d/'collection.json',col);checks=verify(root,q,o.model);assert all(s['converged']==(steps>1) for s in checks['observations']);row={'case':name,'run_id':rid,'gpu':q['gpu_name'],**checks};records.append(row);atomic_json(d/'checks.json',row);print(row,flush=True)
        assert records[0]['observations'][0]['steps']==0 and records[0]['observations'][0]['max_residual_GPa']>1 and records[2]['observations'][0]['max_atomic_force_eV_A']<.018 and not records[2]['observations'][0]['converged'];atomic_json(o.output/'report.json',{'cases':records,'model_sha256':q['sha256'],'runtime':q['runtime']})
    finally:svc.close();svc.store.db.close()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('output',type=Path);p.add_argument('--fixed-evidence',type=Path);p.add_argument('--repo',type=Path,required=True);p.add_argument('--declaration',type=Path,required=True);p.add_argument('--model',type=Path,required=True);o=p.parse_args();o.output.mkdir(exist_ok=False);run(o)
