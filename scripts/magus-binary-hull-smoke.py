"""Independent worker project: native variable-composition ASE EMT search and linear-programming hull check."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import sys
import time

import numpy as np
import yaml
from ase.calculators.emt import EMT
from ase.io import read
from ase.units import GPa
from scipy.optimize import linprog

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker'))
from studio_worker.compute.service import Service
from studio_worker.transport.routes import dispatch
from studio_worker.infrastructure.util import atomic_json


def lp(x,points):
    xs,hs=np.asarray(points).T
    fit=linprog(hs,A_eq=[np.ones(len(xs)),xs],b_eq=[1.,x],bounds=(0,None),method='highs');assert fit.success,fit.message
    return fit.fun


def check(q,root,collection):
    hashes={a['name']:a['sha256'] for a in collection['artifacts'] if a['hash_status']=='snapshot'};assert hashes.keys()==q['files'].keys()|{'binary-hull.json'} and all(sha256((root/n).read_bytes()).hexdigest()==v for n,v in hashes.items());assert q['files'].items()<=hashes.items()
    errors=[];known={};current={};checks=0;deh=0.;calls=[];ref_hulls=[]
    for g in q['generations']:
        n=g['generation'];raw=read(root/f'results/raw{n}.traj',':');sel=read(root/f'results/gen{n}.traj',':');assert len(raw)==g['returned'] and [a.info['identity'] for a in sel]==g['survivors'];assert set(known).isdisjoint(a.info['identity'] for a in raw)
        for a in raw:
            ident=a.info['identity'];f=a.copy();f.calc=EMT();e=f.get_potential_energy();forces=f.get_forces();stress=f.get_stress();err=[abs(e-a.info['energy']),float(np.abs(forces-a.info['forces']).max()),float(np.abs(stress-a.info['stress']).max())];assert err[0]<1e-7 and err[1]<1e-6 and err[2]<1e-7;errors.append(err);h=(e+q['pressure_GPa']*GPa*f.get_volume())/len(f);x=f.symbols.count('Cu')/len(f);assert abs(h-a.info['enthalpy'])<1e-8;known[ident]=(x,h)
        current.update({a.info['identity']:known[a.info['identity']] for a in sel})
    for row in (root/'binary-fitness.jsonl').read_text().splitlines():
        call=json.loads(row);rs=call['rows'];refs=[known[r['id']] for r in rs];artificial=len({x for x,h in refs})==1
        if artificial:refs += [(0.,100.),(1.,100.)]
        for r in rs:
            x,h=known[r['id']];delta=abs(h-lp(x,refs)-r['ehull']);assert delta<1e-7 and abs(r['ehull']+r['fitness'])<1e-12;deh=max(deh,delta);checks+=1
        if call['best']:ref_hulls.append([r['id'] for r in rs if r['fitness']==max(s['fitness'] for s in rs)])
        calls.append(call['generation'])
    assert ref_hulls==[g['best'] for g in q['generations']] and sum(ref_hulls,[])==[a.info['identity'] for a in read(root/'results/best.traj',':')]
    assert len(current)==len(q['pooled']);ref=list(current.values());physical_ends=any(p[0]==0 for p in ref) and any(p[0]==1 for p in ref);assert physical_ends==q['sampled_both_endmembers'];h0=lp(0.,ref) if physical_ends else None;h1=lp(1.,ref) if physical_ends else None
    for r in q['pooled']:
        x,h=current[r['id']];assert r['fraction']==x and abs(r['enthalpy']-h)<1e-7 and abs(r['pooled_ehull']-(h-lp(x,ref)))<1e-7
        if physical_ends:assert abs(r['formation_enthalpy']-(h-(1-x)*h0-x*h1))<1e-7
        else:assert r['formation_enthalpy'] is None
    return {'returned':len(errors),'survivors':len(current),'reference_evaluations':checks,'fitness_calls':len(calls),'max_lp_error_eV_atom':deh,'max_E_F_stress_errors':np.max(errors,axis=0).tolist(),'best':ref_hulls,'compositions':sorted({x for x,h in ref}),'sampled_both_endmembers':physical_ends,'vertices':q['vertices'],'checked_files':len(hashes)}


def run(o):
    w=o.output/'inputs';w.mkdir();svc=Service(o.output/'worker',schedule=False)
    try:
        dec=json.loads(o.declaration.read_text(encoding='utf-8-sig'));env=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'Binary alloy search','python':sys.executable,'source_root':str(o.repo),'magus_source':{k:dec[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id'];svc.register_project({'id':'alloy','name':'Al-Cu variable compositions','policy':{'engines':['magus.search'],'environments':[env],'input_roots':[str(w)],'max_seconds':180}})
        cfg={'structureType':'bulk','formulaType':'var','symbols':['Al','Cu'],'formula':[[1,0],[0,1]],'Fitness':['Ehull'],'full_ele':o.interior,'ele_size':0 if o.interior else 1,'spacegroup':[1],'min_n_atoms':4,'max_n_atoms':4,'initSize':10,'popSize':6,'saveGood':2,'numGen':2,'rand_ratio':.5,'volRatio':2.0,'dRatio':.64,'minVolume':45,'maxVolume':78,'MainCalculator':{'calculator':'emt','jobPrefix':'EMT','mode':'serial','relaxLattice':False,'maxStep':18,'eps':.08,'maxMove':.09,'pressure':2}}
        (w/'config.yaml').write_text(yaml.safe_dump(cfg));(w/'emt.yaml').write_text('{}\n');(w/'pool.txt').write_text('2 2\n' if o.single_fraction else ('' if o.interior else '4 0\n0 4\n')+'3 1\n2 2\n1 3\n');spec={'project_id':'alloy','environment_id':env,'max_seconds':180,'engine':'magus.search','idempotency_key':'native-variable-emt','gpu':0,'parameters':{'binary_hull':True},'inputs':{'config.yaml':str(w/'config.yaml'),'inputFold/EMT/emt.yaml':str(w/'emt.yaml'),'formula-pool.txt':str(w/'pool.txt')}};d=svc.prepare(spec);rid=d['id'];atomic_json(o.output/'draft.json',d);ready=svc.validate(rid);assert ready['status']=='ready',ready['validation'];dispatch(svc,'POST','/api/run/submit',{'run_id':rid});limit=time.monotonic()+190
        while time.monotonic()<limit:
            svc.tick();r=svc.store.run(rid)
            if r['status'] in ('failed','succeeded','cancelled'):break
            time.sleep(.2)
        atomic_json(o.output/'run.json',r);assert r['status']=='succeeded',(r['id'],r['status'],r.get('error'),r.get('output_validation'),r.get('exit'));q=r['output_validation']['binary_hull'];root=Path(r['directory'])/'results';col=svc.collect(rid,[*q['files'],'binary-hull.json']);verification=check(q,root,col);assert verification['sampled_both_endmembers']==(not o.interior) and max(s['pooled_ehull'] for s in q['pooled'])>1e-5
        if o.single_fraction:assert verification['compositions']==[.5] and all(g['artificial_reference_calls']==g['calls'] and g['best_artificial_reference'] for g in q['generations']) and len(q['vertices'])==1
        else:assert len(verification['compositions'])>=2
        atomic_json(o.output/'report.json',{'run_id':rid,'ended':r,'checks':verification,'collection':col});print(rid,verification,flush=True)
    finally:svc.close();svc.store.db.close()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('output',type=Path);p.add_argument('--single-fraction',action='store_true');p.add_argument('--interior',action='store_true');p.add_argument('--repo',type=Path,required=True);p.add_argument('--declaration',type=Path,required=True);o=p.parse_args();o.interior=o.interior or o.single_fraction;o.output.mkdir(exist_ok=False);run(o)
