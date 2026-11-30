"""Native LAMMPS project jobs. Verify each returned energy, mapped atomic force and tensile stress by summing periodic LJ pairs."""
import argparse
from itertools import product
import json
from pathlib import Path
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
from studio_worker.tools.magus_lammps import sha

TEMPLATE='''units metal
atom_style atomic
boundary p p p
read_data data
mass 1 39.948
pair_style lj/cut 8.5
pair_coeff 1 1 0.0103 3.4
pair_modify shift {shift}
thermo_style custom step temp press pe etotal pxx pyy pzz pyz pxz pxy
thermo_modify norm no format float %.17g
dump d all custom 1 out.dump id type x y z fx fy fz
dump_modify d sort id format float %.17g
run 0
'''

def pairs(a,shift):
    cell=a.cell.array;x=a.get_scaled_positions()@cell;n=len(a);rc,ep,sig=8.5,.0103,3.4
    extent=np.ceil(rc*np.linalg.norm(np.linalg.inv(cell),axis=0)).astype(int)+1;f=np.zeros((n,3));w=np.zeros((3,3));energy=0.;cnt=0
    offset=4*ep*((sig/rc)**12-(sig/rc)**6) if shift else 0.
    for k in product(*(range(-m,m+1) for m in extent)):
        dx=x[None,:,:]+np.array(k)@cell-x[:,None,:];r2=(dx**2).sum(axis=2);i,j=np.nonzero((r2>1e-14)&(r2<rc**2));u=(sig**2/r2[i,j])**3;v=4*ep*(u*u-u)-offset;force=(24*ep*(u-2*u*u)/r2[i,j])[:,None]*dx[i,j];np.add.at(f,i,force);energy+=v.sum()/2;w+=dx[i,j].T@force/2;cnt+=len(i)
    return energy,f,w.flat[[0,4,8,5,2,1]]/(a.get_volume()*GPa),cnt//2

def verify(root,q,shift):
    before=read(root/'structures.traj',':');after=read(root/'out.traj',':');errors=[];counts=[];fd=None
    for i,(a,b,r) in enumerate(zip(before,after,q['frames'],strict=True)):
        e,f,s,n=pairs(a,shift);order=r['output_to_input'];counts.append(n);error=[abs(e-r['energy_eV']),np.abs(f[order]-b.info['forces']).max(),np.abs(s-r['tensile_stress_GPa']).max(),abs((e+q['pressure_GPa']*GPa*a.get_volume())/len(a)-r['enthalpy_eV_atom'])];assert np.all(np.array(error)<[1e-10,1e-9,2e-6,5.1e-7]),(i,error,s,r);errors.append(error)
        if i==1:
            ds=1e-5;d=[]
            for component in ('force','xx','yz'):
                v=[]
                for sign in (-1,1):
                    b=a.copy();t=np.eye(3)
                    if component=='force':b.positions[0,0]+=sign*ds
                    elif component=='xx':t[0,0]+=sign*ds
                    else:t[1,2]=t[2,1]=sign*ds/2
                    if component!='force':b.set_cell(a.cell.array@t,scale_atoms=True)
                    v.append(pairs(b,shift)[0])
                d.append((v[1]-v[0])/(2*ds)*(-1 if component=='force' else 1/(a.get_volume()*GPa)))
            ref=[f[0,0],s[0],s[3]];assert min(map(abs,ref))>1e-5 and np.allclose(d,ref,atol=1e-7,rtol=1e-6);fd=d
    assert abs(q['frames'][1]['energy_eV']-q['frames'][2]['energy_eV'])<1e-11 and abs(2*q['frames'][1]['energy_eV']-q['frames'][3]['energy_eV'])<1e-10;assert any(r['output_to_input']!=list(range(len(r['output_to_input']))) for r in q['frames'])
    return {'per_frame_pairs':counts,'max_E_eV_F_eV_A_stress_GPa_H_eV_atom':np.max(errors,axis=0).tolist(),'finite_difference_Fx_sigmaXX_sigmaYZ':fd}


def main(o):
    w=o.out/'inputs';w.mkdir();s=Service(o.out/'worker',schedule=False);reports={};neg={}
    try:
        dec=json.loads(o.declaration.read_text(encoding='utf-8-sig'));env=dispatch(s,'POST','/api/tool-magus/environment',{'name':'LAMMPS metal / CPU','python':sys.executable,'source_root':str(o.repo),'lmp':str(o.lmp),'magus_source':{k:dec[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id'];s.register_project({'id':'argon','name':'Periodic argon LJ','policy':{'environments':[env],'engines':['magus.calculate'],'input_roots':[str(w)],'max_seconds':120}})
        a=bulk('Ar','fcc',a=5.43,cubic=True);b=a.copy();b.set_cell([[5.49,0,0],[.35,5.48,0],[.12,-.20,5.35]],scale_atoms=True);b.positions[0]+=[.16,-.18,.22];c=b[[2,0,3,1]];c.positions[1]+=c.cell.array[1];d=b.repeat((2,1,1));write(w/'argon.traj',[a,b,c,d]);cfg={'symbols':['Ar'],'formula':[1],'MainCalculator':{'calculator':'lammps','mode':'serial','jobPrefix':'LM','units':'metal','pressure':2}};conf=w/'argon.yaml';conf.write_text(yaml.safe_dump(cfg));spec={'project_id':'argon','environment_id':env,'engine':'magus.calculate','gpu':0,'max_seconds':120,'parameters':{'mode':'scf'}}
        for shift in ('yes','no'):
            dest=o.out/shift;dest.mkdir();p=w/(shift+'.in');p.write_text(TEMPLATE.format(shift=shift));ins={'config.yaml':str(conf),'structures.traj':str(w/'argon.traj'),'inputFold/LM/in.scf':str(p)};draft=s.prepare({**spec,'inputs':ins,'idempotency_key':'argon-'+shift});rid=draft['id'];ready=s.validate(rid);atomic_json(dest/'draft.json',ready);assert ready['status']=='ready',ready['validation'];dispatch(s,'POST','/api/run/submit',{'run_id':rid});deadline=time.monotonic()+125
            while time.monotonic()<deadline:
                s.tick();run=s.store.run(rid)
                if run['status'] in ('succeeded','failed','cancelled'):break
                time.sleep(.15)
            atomic_json(dest/'run.json',run);assert run['status']=='succeeded',(run.get('error'),run.get('exit'),run.get('output_validation'),rid);q=run['output_validation']['lammps'];root=Path(run['directory'])/'results';col=s.collect(rid,['lammps-results.json','lammps-runtime.json','out.traj',*q['files']]);atomic_json(dest/'collection.json',col);h={a['name']:a['sha256'] for a in col['artifacts'] if a['hash_status']=='snapshot'};assert len(h)==3+len(q['files']) and all(sha(root/k)==v for k,v in h.items());checks=verify(root,q,shift=='yes');reports[shift]={'run_id':rid,'q':q,'checks':checks};atomic_json(dest/'check.json',checks);print(shift,rid,checks,flush=True)
        y,n=(reports[k] for k in ('yes','no'));ucut=4*.0103*((3.4/8.5)**12-(3.4/8.5)**6);assert all(abs((a['energy_eV']-b['energy_eV'])+m*ucut)<1e-11 and abs(a['max_force_eV_A']-b['max_force_eV_A'])<1e-12 for a,b,m in zip(y['q']['frames'],n['q']['frames'],y['checks']['per_frame_pairs']))
        for key in ('real-units','other-command','constraints','nonperiodic'):
            from ase.constraints import FixAtoms
            bad=dict(ins)
            if key in ('real-units','other-command'):
                p=w/(key+'.in');p.write_text(TEMPLATE.format(shift='no').replace('units metal','units real') if key=='real-units' else TEMPLATE.format(shift='no')+'run 1\n');bad['inputFold/LM/in.scf']=str(p)
            else:
                a=b.copy()
                if key=='constraints':a.set_constraint(FixAtoms(indices=[0]))
                else:a.pbc[2]=False
                p=w/(key+'.traj');write(p,a);bad['structures.traj']=str(p)
            draft=s.prepare({**spec,'inputs':bad,'idempotency_key':key});r=s.validate(draft['id']);assert r['validation']['status']=='failed' and not r.get('exit');neg[key]=r['validation']['message']
        atomic_json(o.out/'report.json',{'cases':reports,'negative':neg})
    finally:s.close();s.store.db.close()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('out',type=Path);p.add_argument('--lmp',type=Path,required=True);p.add_argument('--repo',type=Path,required=True);p.add_argument('--declaration',type=Path,required=True);o=p.parse_args();o.out.mkdir(exist_ok=False);main(o)
