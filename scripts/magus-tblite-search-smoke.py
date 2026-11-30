"""Run the project-authorized native search, then recalculate all its raw candidates from collected ASE trajectories."""
import argparse
import hashlib
import json
from pathlib import Path
from runpy import run_path
import sys
import time

from ase.io import read
from ase.units import GPa
import numpy as np
import yaml

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker'))
from studio_worker.compute.service import Service
from studio_worker.transport.routes import dispatch
from studio_worker.infrastructure.util import atomic_json


def verify(q, root, collection):
    point = run_path(str(Path(__file__).with_name('magus-tblite-smoke.py')))['point']
    hashes = {a['name']:a['sha256'] for a in collection['artifacts'] if a['hash_status']=='snapshot'}
    assert set(hashes)==set(q['files'])|{'tblite-search.json'} and q['files'].items() <= hashes.items()
    for name, checksum in hashes.items():assert hashlib.sha256((root/name).read_bytes()).hexdigest()==checksum
    assert q['generations'][1]['generation']==2 and len(q['generations'])==2
    assert any(c['parents'] for c in q['generations'][1]['candidates'])
    assert any(c['steps']>0 for g in q['generations'] for c in g['candidates'])
    errors=[];energies={};expected_best=[]
    for g in q['generations']:
        raw=read(root/f"results/raw{g['generation']}.traj",':');assert len(raw)==len(g['candidates'])
        for a,c in zip(raw,g['candidates']):
            e,f,s=point(a,q['method']);h=(e+q['pressure_GPa']*GPa*a.get_volume())/len(a)
            assert a.info['identity']==c['id'] and np.isclose(h,c['enthalpy_eV_atom'],atol=1e-6,rtol=0)
            df=np.max(np.abs(f-a.info['forces']));ds=np.max(np.abs(s-a.info['stress']));de=abs(e-c['energy_eV'])
            assert de<1e-5 and df<1e-4 and ds<1e-6,(c['id'],de,df,ds)
            assert (np.linalg.norm(f,axis=1).max()<q['force_threshold_eV_A'])==c['force_converged']
            energies[c['id']]=h;errors.append([de,float(df),float(ds)])
        selected=[a.info['identity'] for a in read(root/f"results/good{g['generation']}.traj",':')];expected_best.append(min(selected,key=energies.__getitem__))
    assert expected_best==q['best']==[a.info['identity'] for a in read(root/'results/best.traj',':')]
    return {'frames':len(errors),'max_E_F_stress_errors':np.max(errors,axis=0).tolist(),'best':expected_best,'checked_files':len(hashes)}


def run(o):
    w=o.output/'inputs';w.mkdir();svc=Service(o.output/'worker',schedule=False)
    try:
        dec=json.loads(o.declaration.read_text(encoding='utf-8-sig'));env=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'Native TBLite crystal search','python':sys.executable,'source_root':str(o.repo),'magus_source':{k:dec[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id']
        svc.register_project({'id':'tb-search','name':'Independent carbon structure search','policy':{'engines':['magus.search'],'environments':[env],'input_roots':[str(w)],'max_seconds':240}})
        cfg={'symbols':['C'],'formula':[2],'min_n_atoms':2,'max_n_atoms':2,'spacegroup':[1],'minVolume':14,'maxVolume':20,'volRatio':2,'dRatio':.72,'popSize':4,'saveGood':2,'initSize':3,'numGen':2,'randRatio':.5,'MainCalculator':{'calculator':'tblite','mode':'serial','jobPrefix':'TB','relaxLattice':False,'eps':.10,'maxMove':.07,'maxStep':o.steps,'pressure':2}}
        (w/'search.yaml').write_text(yaml.safe_dump(cfg));(w/'tblite.yaml').write_text(yaml.safe_dump({'method':'GFN1-xTB','accuracy':.05,'verbosity':0}));draft=svc.prepare({'engine':'magus.search','gpu':0,'max_seconds':240,'idempotency_key':'native-tblite-search','project_id':'tb-search','environment_id':env,'parameters':{},'inputs':{'config.yaml':str(w/'search.yaml'),'inputFold/TB/tblite.yaml':str(w/'tblite.yaml')}});rid=draft['id'];atomic_json(o.output/'draft.json',draft);ready=svc.validate(rid);assert ready['status']=='ready',ready['validation'];dispatch(svc,'POST','/api/run/submit',{'run_id':rid});end=time.monotonic()+250
        while time.monotonic()<end:
            svc.tick();r=svc.store.run(rid)
            if r['status'] in ('failed','succeeded','cancelled'):break
            time.sleep(.25)
        atomic_json(o.output/'run.json',r);assert r['status']=='succeeded',(r['status'],r.get('error'),r.get('exit'),r.get('output_validation'));q=r['output_validation']['tblite_search'];root=Path(r['directory'])/'results';col=svc.collect(rid,[*q['files'],'tblite-search.json']);checks=verify(q,root,col);atomic_json(o.output/'report.json',{'run_id':rid,'ended':r,'checks':checks,'collection':col,'calc':cfg['MainCalculator']});print(rid,checks,[(g['generation'],[(c['id'],c['steps'],c['force_converged']) for c in g['candidates']]) for g in q['generations']])
    finally:svc.close();svc.store.db.close()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('output',type=Path);p.add_argument('--declaration',required=True,type=Path);p.add_argument('--repo',required=True,type=Path);p.add_argument('--steps',default=35,type=int);o=p.parse_args();o.output.mkdir(exist_ok=False);run(o)
