"""Workstation KIM check: independently sum a shifted Morse pair potential and the SW two-/three-body terms."""
import argparse
from hashlib import sha256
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

SW='SW_StillingerWeber_1985_Si__MO_405512056662_005'
MORSE='Morse_Shifted_GirifalcoWeizer_1959MedCutoff_Al__MO_279544746097_004'


def energy(a,model):
    # Enumerate lattice images explicitly; no KIM/ASE calculator or neighbor-list implementation.
    sw=model==SW;cut=3.77118 if sw else 9.77941
    frac=a.get_scaled_positions();cell=a.cell.array;bounds=np.ceil(cut*np.linalg.norm(np.linalg.inv(cell),axis=0)).astype(int)+1
    shifts=np.array(list(product(*(range(-n,n+1) for n in bounds))));total=three=0.
    for center in frac:
        d=((frac[:,None,:]-center+shifts)@cell).reshape(-1,3);r=np.linalg.norm(d,axis=1);active=(r>1.e-8)&(r<cut);r=r[active];d=d[active]
        if sw:
            s=2.0951;A=15.2848479197914;B=.6022245584;total+=.5*np.sum(A*(B*(s/r)**4-1)*np.exp(s/(r-cut)))
            cs=(d/r[:,None])@(d/r[:,None]).T;w=np.exp(2.51412/(r-cut));triplets=45.5322*np.sum(np.triu((cs+1./3)**2*np.outer(w,w),1));total+=triplets;three+=triplets
        else:
            def v(r):
                u=np.exp(-1.1646*(r-3.253));return .2703*(u*u-2*u)
            total+=.5*np.sum(v(r)-v(cut))
    return float(total),float(three)


def fd_step(a,model):
    # Energy-shifted Morse has a slope discontinuity at rc. Do not difference across a shell there.
    if model!=MORSE:return 2.e-5
    frac=a.get_scaled_positions();cell=a.cell.array;rc=9.77941
    bounds=np.ceil((rc+.1)*np.linalg.norm(np.linalg.inv(cell),axis=0)).astype(int)+1
    shifts=np.array(list(product(*(range(-n,n+1) for n in bounds))));gap=min(np.min(np.abs(np.linalg.norm((frac[:,None,:]-center+shifts)@cell,axis=-1)-rc)) for center in frac)
    h=min(2.e-5,float(gap)/(4*(rc+.1)))
    if h<2.e-9:raise ValueError('A Morse shell lies too close to cutoff for a stable centered derivative')
    return h


def check(q,root,col):
    rt=q['runtime'];model=rt['model']['id'];hs={a['name']:a['sha256'] for a in col['artifacts'] if a['hash_status']=='snapshot'};assert set(hs)=={'kim-results.json','kim-loaded.json','out.traj'}|q['files'].keys();assert all(sha256((root/n).read_bytes()).hexdigest()==v for n,v in hs.items());assert all(sha256(Path(rt[k]['path']).read_bytes()).hexdigest()==rt[k]['sha256'] for k in ('model','driver'));assert q['ase_class']=='KIMModelCalculator' and q['calculator_class']=='KIMCalculator'
    maxerr=np.zeros(3);sites=0;max3=0.;rows=[];final=read(root/'out.traj',':')
    for i,row in enumerate(q['frames']):
        hist=read(root/f'calcFold/KM/frame-{i:04d}.traj',':') if q['mode']=='relax' else [final[i]]
        for j,a in enumerate(hist):
            eps=fd_step(a,model);e,e3=energy(a,model);max3=max(max3,e3);f=np.zeros((len(a),3));stress=[]
            for atom,axis in product(range(len(a)),range(3)):
                vals=[]
                for sign in (-1,1):
                    b=a.copy();b.positions[atom,axis]+=sign*eps;vals.append(energy(b,model)[0])
                f[atom,axis]=-(vals[1]-vals[0])/(2*eps)
            for x,y in [(0,0),(1,1),(2,2),(1,2),(0,2),(0,1)]:
                vals=[]
                for sign in (-1,1):
                    b=a.copy();strain=np.eye(3);strain[x,y]+=sign*eps/(1 if x==y else 2)
                    if x!=y:strain[y,x]+=sign*eps/2
                    b.set_cell(a.cell.array@strain,scale_atoms=True);vals.append(energy(b,model)[0])
                stress.append((vals[1]-vals[0])/(2*eps*a.get_volume()))
            if q['mode']=='scf':en=a.info['energy'];fo=a.info['forces'];st=a.info['stress']
            else:en=a.get_potential_energy();fo=a.get_forces();st=a.get_stress()
            err=np.array([abs(e-en),np.max(np.abs(f-fo)),np.max(np.abs(stress-st))]);assert np.all(err<[1e-8,1e-6,2e-7]),(model,i,j,err,e,en,stress,st);maxerr=np.maximum(maxerr,err);sites+=1
        assert abs((e+q['pressure_GPa']*GPa*a.get_volume())/len(a)-row['enthalpy_eV_atom'])<1e-8;rows.append({'energy_eV':e,'max_force_eV_A':np.linalg.norm(f,axis=1).max(),'three_body_eV':e3,**{k:row[k] for k in ('steps','converged') if k in row}})
    if model==SW:assert max3>.001
    return {'history_states':sites,'max_independent_E_F_stress_errors':maxerr.tolist(),'max_three_body_eV':max3,'endpoints':rows}


def main(o):
    w=o.out/'inputs';w.mkdir();svc=Service(o.out/'worker',schedule=False);rows=[]
    try:
        dec=json.loads(o.declaration.read_text(encoding='utf-8-sig'));env=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'OpenKIM portable models','python':sys.executable,'source_root':str(o.repo),'magus_source':{k:dec[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id'];svc.register_project({'id':'kim','name':'Installed Si and Al models','policy':{'engines':['magus.calculate'],'environments':[env],'input_roots':[str(w)],'max_seconds':90}})
        for label,alias,model,mode,limit in [('sw-scf','kim',SW,'scf',0),('morse-scf','KIM',MORSE,'scf',0),('sw-relax','KIM',SW,'relax',25),('morse-one','kim',MORSE,'relax',1)]:
            d=o.out/label;d.mkdir();sw=model==SW;a=bulk('Si' if sw else 'Al','diamond' if sw else 'fcc',a=5.45 if sw else 4.04,cubic=not sw);a.positions[0]+=[.09,-.07,.025];b=a.copy();strain=np.array([[1.025,.014,0],[.014,.992,-.009],[0,-.009,1.008]]);b.set_cell(a.cell.array@strain,scale_atoms=True);a.info.update(energy=41.,forces=np.ones((len(a),3)),enthalpy=77.,stress=np.ones(6));write(w/(label+'.traj'),[a,b]);cfg={'symbols':['Si' if sw else 'Al'],'formula':[1],'MainCalculator':{'calculator':alias,'model':model,'jobPrefix':'KM','mode':'serial','pressure':3,'relaxLattice':False,'eps':.025,'maxMove':.08,'maxStep':limit}};(w/(label+'.yaml')).write_text(yaml.safe_dump(cfg));spec={'engine':'magus.calculate','gpu':0,'project_id':'kim','environment_id':env,'idempotency_key':'kim-'+label,'max_seconds':90,'parameters':{'mode':mode,'kim_model':model},'inputs':{'config.yaml':str(w/(label+'.yaml')),'structures.traj':str(w/(label+'.traj'))}};draft=svc.prepare(spec);rid=draft['id'];ready=svc.validate(rid);atomic_json(d/'draft.json',ready);assert ready['status']=='ready',ready['validation'];dispatch(svc,'POST','/api/run/submit',{'run_id':rid});end=time.monotonic()+100
            while time.monotonic()<end:
                svc.tick();r=svc.store.run(rid)
                if r['status'] in ('succeeded','failed','cancelled'):break
                time.sleep(.2)
            atomic_json(d/'run.json',r);assert r['status']=='succeeded',(rid,r.get('exit'),r.get('error'),r.get('output_validation'));q=r['output_validation']['kim'];assert q['calculator']==alias and q['runtime']['model']['id']==model and q['mode']==mode and q['supported']==cfg['symbols'];col=svc.collect(rid,['kim-results.json','kim-loaded.json','out.traj',*q['files']]);atomic_json(d/'collection.json',col);checks=check(q,Path(r['directory'])/'results',col);assert mode!='relax' or all(f['converged']==sw for f in q['frames']);row={'case':label,'run_id':rid,'alias':alias,'model':model,'runtime':q['runtime'],**checks};atomic_json(d/'checks.json',row);rows.append(row);print(label,rid,checks,flush=True)
        negative=[]
        for key,c,params,file in [('mismatched',cfg,{'mode':'scf','kim_model':SW},label),('elements',cfg,{'mode':'scf','kim_model':MORSE},'sw-scf'),('cell',{**cfg,'MainCalculator':{**cfg['MainCalculator'],'relaxLattice':True}},spec['parameters'],label)]:
            (w/(key+'.yaml')).write_text(yaml.safe_dump(c));d=svc.prepare({**spec,'idempotency_key':key,'parameters':params,'inputs':{'config.yaml':str(w/(key+'.yaml')),'structures.traj':str(w/(file+'.traj'))}});bad=svc.validate(d['id']);assert bad['validation']['status']=='failed';negative.append([key,bad['validation']['message']])
        atomic_json(o.out/'report.json',{'runs':rows,'negative':negative})
    finally:svc.close();svc.store.db.close()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('out',type=Path);p.add_argument('--repo',type=Path,required=True);p.add_argument('--declaration',type=Path,required=True);o=p.parse_args();o.out.mkdir(exist_ok=False);main(o)
