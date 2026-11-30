"""Run registered EAM/alloy project jobs; independently enumerate periodic neighbors and differentiate the tabulated many-body energy."""
import argparse
import json
from itertools import product
from pathlib import Path
import sys
import time

import numpy as np
import yaml
from ase.build import bulk
from ase.calculators.eam import EAM
from ase.io import read,write
from ase.units import GPa
from scipy.interpolate import CubicHermiteSpline

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker'))
from studio_worker.compute.service import Service
from studio_worker.transport.routes import dispatch
from studio_worker.infrastructure.util import atomic_json
from studio_worker.tools.magus_lammps import sha

DECK='''units metal
atom_style atomic
boundary p p p
read_data data
pair_style eam/alloy
pair_coeff * * potential.eam.alloy {types}
thermo_style custom step temp press pe etotal pxx pyy pzz pyz pxz pxy
thermo_modify norm no format float %.17g
dump d all custom 1 out.dump id type x y z fx fy fz
dump_modify d sort id format float %.17g
run 0
'''


def spline(values,dx):
    slopes=np.gradient(values,dx);slopes[2:-2]=(8*(values[3:-1]-values[1:-3])+values[:-4]-values[4:])/(12*dx)
    return CubicHermiteSpline(np.arange(len(values))*dx,values,slopes,extrapolate=False)


class Reference:
    def __init__(self,path):
        # ASE reads the raw tables; the independent energy path does not call its neighbor, force or stress implementation.
        self.ase=EAM(potential=str(path));c=self.ase;self.rc=c.cutoff;self.elements=c.elements
        self.embedding=[spline(v,c.drho) for v in c.embedded_data];self.density=[spline(v,c.dr) for v in c.density_data]
        self.rphi={(i,j):spline(c.rphi_data[j,i],c.dr) for i in range(len(c.elements)) for j in range(i+1)}
    def energy(self,a):
        cell=a.cell.array;n=len(a);xyz=a.get_scaled_positions()@cell;types=np.array([self.elements.index(s) for s in a.get_chemical_symbols()]);limits=np.ceil(self.rc*np.linalg.norm(np.linalg.inv(cell),axis=0)).astype(int)+1
        shifts=np.array(list(product(*(range(-k,k+1) for k in limits))))@cell
        vectors=xyz[None,None,:,:]+shifts[:,None,None,:]-xyz[None,:,None,:];dist=np.linalg.norm(vectors,axis=-1);_,i,j=np.nonzero((dist>1e-10)&(dist<self.rc));r=dist[(dist>1e-10)&(dist<self.rc)];assert len(r)>0
        rho=np.zeros(n);pair=0.
        for s,interp in enumerate(self.density):
            m=types[j]==s;np.add.at(rho,i[m],interp(r[m]))
        for (s,t),interp in self.rphi.items():
            mask=(np.maximum(types[i],types[j])==s)&(np.minimum(types[i],types[j])==t);pair+=.5*np.sum(interp(r[mask])/r[mask])
        emb=sum(np.sum(interp(rho[types==s])) for s,interp in enumerate(self.embedding));assert np.isfinite(emb+pair);return float(emb+pair),float(emb),float(pair),len(r)//2


def reference_check(root,q,path):
    ref=Reference(path);before=read(root/'structures.traj',':');after=read(root/'out.traj',':');rows=[];ds=1e-5
    for a,b,frame in zip(before,after,q['frames'],strict=True):
        energy,emb,pair,n=ref.energy(a);f=np.zeros((len(a),3));stress=[]
        for i,j in np.ndindex(f.shape):
            l=a.copy();h=a.copy();l.positions[i,j]-=ds;h.positions[i,j]+=ds;f[i,j]=(ref.energy(l)[0]-ref.energy(h)[0])/(2*ds)
        for i,j in ((0,0),(1,1),(2,2),(1,2),(0,2),(0,1)):
            change=np.zeros((3,3));change[i,j]=change[j,i]=ds if i==j else ds/2;l=a.copy();h=a.copy();l.set_cell(a.cell.array@(np.eye(3)-change),scale_atoms=True);h.set_cell(a.cell.array@(np.eye(3)+change),scale_atoms=True);stress.append((ref.energy(h)[0]-ref.energy(l)[0])/(2*ds*a.get_volume()*GPa))
        a.calc=ref.ase;ae=a.get_potential_energy();af=a.get_forces();ast=a.get_stress()/GPa;order=frame['output_to_input'];assert b.get_chemical_symbols()==a[order].get_chemical_symbols() and frame['type_ids']==[q['type_elements'].index(s)+1 for s in b.get_chemical_symbols()]
        native_f=np.asarray(b.info['forces']);native_s=np.asarray(frame['tensile_stress_GPa']);errors=[abs(energy-frame['energy_eV']),float(np.max(abs(f[order]-native_f))),float(np.max(abs(stress-native_s)))];other=[abs(ae-frame['energy_eV']),float(np.max(abs(af[order]-native_f))),float(np.max(abs(ast-native_s)))];assert np.all(np.array(errors)<[4e-9,3e-7,6e-5]),(frame['frame'],errors);assert abs((energy+q['pressure_GPa']*GPa*a.get_volume())/len(a)-frame['enthalpy_eV_atom'])<5.1e-7
        rows.append({'frame':frame['frame'],'pair_eV':pair,'embedding_eV':emb,'periodic_pairs':n,'E_F_stress_errors':errors,'ASE_cubic_spline_E_F_stress_differences':other})
    assert all(all(s.startswith('WARNING: No fixes with time integration') for s in f['warnings']) for f in q['frames']);assert q['frames'][2]['max_force_eV_A']>.01 and abs(q['frames'][2]['energy_eV']-q['frames'][3]['energy_eV'])<1e-10 and abs(2*q['frames'][2]['energy_eV']-q['frames'][4]['energy_eV'])<1e-10
    return {'frames':rows,'max_E_eV_F_eV_A_stress_GPa':np.max([r['E_F_stress_errors'] for r in rows],axis=0).tolist(),'max_differences_to_ASE_EAM':np.max([r['ASE_cubic_spline_E_F_stress_differences'] for r in rows],axis=0).tolist(),'fd_step':ds}


def frames(partner):
    cu=bulk('Cu','fcc',a=3.65,cubic=True);end=bulk(partner,'fcc',a=4.05 if partner=='Al' else 3.53,cubic=True);lat=3.88 if partner=='Al' else 3.60;a=bulk('Cu','fcc',a=lat,cubic=True);a[1].symbol=partner;a.set_cell([[lat*1.01,0,0],[.123,lat*.99,0],[-.098,.146,lat]],scale_atoms=True);a.positions[0]+=[.043,-.057,.032];a.positions[1]+=[-.023,.006,.027];perm=a[[1,3,0,2]];perm.positions[2]+=perm.cell[0];return [cu,end,a,perm,a.repeat((1,2,1))]


def checked_run(r,col,pot):
    assert r['status']=='succeeded', (r['id'],r.get('error'),r.get('output_validation'));q=r['output_validation']['lammps'];root=Path(r['directory'])/'results';assets={a['name']:a['sha256'] for a in col['artifacts'] if a['hash_status']=='snapshot'}
    assert q['potential']['sha256']==sha(pot) and set(assets)=={'lammps-results.json','lammps-runtime.json','out.traj',*q['files']} and len(assets)==20 and all(sha(root/n)==h for n,h in assets.items());return reference_check(root,q,pot)


def run(o):
    svc=Service(o.out/'worker',schedule=False);w=o.out/'inputs';w.mkdir();cases={};negative={}
    try:
        dec=json.loads(o.declaration.read_text(encoding='utf-8-sig'));env=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'LAMMPS EAM/alloy','source_root':str(o.repo),'python':sys.executable,'lmp':str(o.lmp),'magus_source':{k:dec[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id'];svc.register_project({'id':'alloys','name':'Metal alloy potentials','policy':{'engines':['magus.calculate'],'environments':[env],'input_roots':[str(w)],'max_seconds':120}})
        for key,partner,order in [('al-cu','Al',['Cu','Al']),('al-cu-flip','Al',['Al','Cu']),('cu-ni','Ni',['Cu','Ni'])]:
            d=o.out/key;d.mkdir();
            if key=='al-cu' and o.reuse_alcu:
                # Reuse the completed scientific job; verify its collected files before comparison. Do not resubmit.
                prev=o.reuse_alcu;r=json.loads((prev/'run.json').read_bytes());q=r['output_validation']['lammps'];assert q['type_elements']==order and r['environment_id']==env;checks=checked_run(r,json.loads((prev/'collection.json').read_bytes()),o.potentials/'AlCu.eam.alloy');cases[key]={'run_id':r['id'],'original_record':str(prev/'run.json'),'type_elements':order,'potential':q['potential'],'energies_eV':[f['energy_eV'] for f in q['frames']],**checks};atomic_json(d/'checks.json',checks);print('rechecked',key,r['id'],checks['max_E_eV_F_eV_A_stress_GPa'],flush=True);continue
            pot=o.potentials/('AlCu.eam.alloy' if partner=='Al' else 'CuNi.eam.alloy');p=w/pot.name
            if not p.exists():p.write_bytes(pot.read_bytes())
            cfg={'symbols':[partner,'Cu'],'formula':[1,1],'MainCalculator':{'calculator':'lammps','mode':'serial','jobPrefix':'LM','units':'metal','pressure':3}};conf=w/(key+'.yaml');conf.write_text(yaml.safe_dump(cfg));src=w/(key+'.traj');write(src,frames(partner));deck=w/(key+'.in');deck.write_text(DECK.format(types=' '.join(order)));ins={'config.yaml':str(conf),'structures.traj':str(src),'inputFold/LM/in.scf':str(deck),'inputFold/LM/potential.eam.alloy':str(p)};spec={'engine':'magus.calculate','project_id':'alloys','environment_id':env,'gpu':0,'parameters':{'mode':'scf'},'max_seconds':120,'inputs':ins};draft=svc.prepare({**spec,'idempotency_key':'EAM-'+key});rid=draft['id'];r=svc.validate(rid);atomic_json(d/'draft.json',r);assert r['status']=='ready',r['validation'];dispatch(svc,'POST','/api/run/submit',{'run_id':rid});deadline=time.monotonic()+125
            while time.monotonic()<deadline:
                svc.tick();r=svc.store.run(rid)
                if r['status'] in ('succeeded','failed','cancelled'):break
                time.sleep(.2)
            atomic_json(d/'run.json',r);assert r['status']=='succeeded',(rid,r.get('error'),r.get('exit'),r.get('output_validation'));q=r['output_validation']['lammps'];root=Path(r['directory'])/'results';assert q['potential']['sha256']==sha(pot) and q['type_elements']==order;col=svc.collect(rid,['lammps-results.json','lammps-runtime.json','out.traj',*q['files']]);atomic_json(d/'collection.json',col);checks=checked_run(r,col,pot);atomic_json(d/'checks.json',checks);cases[key]={'run_id':rid,'type_elements':order,'potential':q['potential'],'energies_eV':[f['energy_eV'] for f in q['frames']],**checks};print(key,rid,checks['max_E_eV_F_eV_A_stress_GPa'],checks['max_differences_to_ASE_EAM'],flush=True)
        assert np.allclose(cases['al-cu']['energies_eV'],cases['al-cu-flip']['energies_eV'],atol=1e-10,rtol=0);assert abs(cases['al-cu']['energies_eV'][0]-cases['cu-ni']['energies_eV'][0])>.01
        for key in ('wrong-model','truncated','duplicate-type','outside-elements','unbound'):
            bad=dict(ins)
            if key=='wrong-model':bad['inputFold/LM/potential.eam.alloy']=str(w/'AlCu.eam.alloy')
            elif key=='truncated':short=w/'short.eam.alloy';short.write_bytes(p.read_bytes()[:3000]);bad['inputFold/LM/potential.eam.alloy']=str(short)
            elif key=='duplicate-type':wrong=w/'repeated.in';wrong.write_text(DECK.format(types='Cu Cu'));bad['inputFold/LM/in.scf']=str(wrong)
            elif key=='outside-elements':wrong=w/'al.traj';write(wrong,bulk('Al','fcc',a=4.05));bad['structures.traj']=str(wrong)
            else:del bad['inputFold/LM/potential.eam.alloy']
            rid=svc.prepare({**spec,'inputs':bad,'idempotency_key':'eam-'+key})['id'];r=svc.validate(rid);assert r['validation']['status']=='failed' and not r.get('exit');negative[key]=r['validation']['message']
        atomic_json(o.out/'report.json',{'cases':cases,'negative':negative})
    finally:svc.close();svc.store.db.close()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('out',type=Path);p.add_argument('--reuse-alcu',type=Path,help='Previously finished first Al–Cu case with collection; verify original instead of resubmission');p.add_argument('--lmp',type=Path,required=True);p.add_argument('--repo',type=Path,required=True);p.add_argument('--declaration',type=Path,required=True);p.add_argument('--potentials',type=Path,required=True);o=p.parse_args();o.out.mkdir(exist_ok=False);run(o)
