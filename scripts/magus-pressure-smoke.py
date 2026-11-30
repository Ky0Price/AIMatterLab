"""Verify native calculate pressure precedence on identical geometries, not a pressure relaxation or EOS fit."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import sys
import time

import numpy as np
import yaml
from ase.build import bulk
from ase.calculators.emt import EMT
from ase.calculators.lj import LennardJones
from ase.io import read,write

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker'))
from studio_worker.compute.service import Service
from studio_worker.transport.routes import dispatch
from studio_worker.infrastructure.util import atomic_json

EV_A3_PER_GPA=1e-21/1.602176634e-19  # SI: 1 GPa Å³ in eV, using the exact elementary charge.
CASES=[('default','emt',None,None,None,None,0),('top','emt',2.75,None,None,None,2.75),('cli','emt',2.75,-3,None,None,-3),('stage','emt',2.75,-3,1.125,None,1.125),('template','emt',2.75,-3,1.125,-.625,-.625),('zero','emt',2.75,0,None,None,0),('lj-cli','lj',-1.5,4,None,None,4),('lj-stage','lj',-1.5,4,-2.25,None,-2.25)]


def main(o):
    w=o.out/'inputs';w.mkdir();svc=Service(o.out/'worker',schedule=False);records={};baseline={};negative={}
    try:
        dec=json.loads(o.declaration.read_text(encoding='utf-8-sig'));env=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'EMT/LJ native pressure checks','source_root':str(o.repo),'python':sys.executable,'magus_source':{k:dec[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id'];svc.register_project({'id':'pressure','name':'Single-point pressure precedence','policy':{'engines':['magus.calculate'],'environments':[env],'max_seconds':90,'input_roots':[str(w)]}})
        a=bulk('Al','fcc',a=4.05);b=bulk('Al','fcc',a=4.05,cubic=True);b.set_cell([[4.25,0,0],[.09,4.01,0],[-.06,.08,3.97]],scale_atoms=True);b.positions[0]+=[.092,-.081,.125];c=b.repeat((2,1,1));a.info.update(energy=9999.,enthalpy=-42.,forces=[[12.,0.,0.]],stress=[12.]*6);src=w/'input.traj';write(src,[a,b,c]);base={'project_id':'pressure','environment_id':env,'engine':'magus.calculate','gpu':0,'max_seconds':90};opts={'epsilon':.27,'sigma':2.53,'rc':6.8,'smooth':False}
        for key,model,top,cli,stage,template,expected in CASES:
            d=o.out/key;d.mkdir();ca={'calculator':model,'jobPrefix':model.upper(),'mode':'serial'};cfg={'symbols':['Al'],'formula':[1],'MainCalculator':ca};par={'mode':'scf','pressure_report':True};parameters={} if model=='emt' else opts.copy()
            if top is not None:cfg['pressure']=top
            if cli is not None:par['pressure']=cli
            if stage is not None:ca['pressure']=stage
            if template is not None:parameters['pressure']=template
            conf=w/(key+'-config.yaml');conf.write_text(yaml.safe_dump(cfg));deck=w/(key+'-template.yaml');deck.write_text(yaml.safe_dump(parameters));port=f'inputFold/{model.upper()}/{model}.yaml';ins={'config.yaml':str(conf),'structures.traj':str(src),port:str(deck)};spec={**base,'inputs':ins,'parameters':par,'idempotency_key':'pressure-'+key};rid=svc.prepare(spec)['id'];r=svc.validate(rid);atomic_json(d/'draft.json',r);assert r['status']=='ready',(rid,r['validation']);assert r['validation']['pressure_plan']['pressure_GPa']==expected;dispatch(svc,'POST','/api/run/submit',{'run_id':rid});end=time.monotonic()+96
            while time.monotonic()<end:
                svc.tick();r=svc.store.run(rid)
                if r['status'] in ('succeeded','failed','cancelled'):break
                time.sleep(.15)
            atomic_json(d/'run.json',r);assert r['status']=='succeeded',(rid,r.get('exit'),r.get('error'),r.get('output_validation'));q=r['output_validation']['pressure_report'];assert q['observed']['pressure_GPa']==expected and len(q['frames'])==3 and len(q['chain'])==1+sum(x is not None for x in (top,cli,stage,template));command=r['command'];assert ('--pressure' in command)==(cli is not None);assert cli is None or command[command.index('--pressure')+1]==str(cli);col=svc.collect(rid,[*ins,'out.traj','pressure-loaded.json','pressure-results.json']);hs={f['name']:f['sha256'] for f in col['artifacts'] if f['hash_status']=='snapshot'};root=Path(r['directory'])/'results';assert len(hs)==6 and all(sha256((root/n).read_bytes()).hexdigest()==h for n,h in hs.items());atomic_json(d/'collection.json',col);out=read(root/'out.traj',':');errs=[];signature=[]
            for original,t,row in zip([a,b,c],out,q['frames'],strict=True):
                ref=original.copy();ref.calc=EMT() if model=='emt' else LennardJones(**opts);e=ref.get_potential_energy();f=ref.get_forces();s=ref.get_stress();v=abs(np.linalg.det(ref.cell.array));h=(e+expected*v*EV_A3_PER_GPA)/len(ref);sig=np.r_[t.info['energy'],np.ravel(t.info['forces']),t.info['stress']];signature.append(sig);err=[abs(row['energy_eV']-e),abs(t.info['forces']-f).max(),abs(t.info['stress']-s).max(),abs(row['enthalpy_eV_atom']-h),abs(row['internal_pressure_GPa']+s[:3].mean()/EV_A3_PER_GPA)];assert np.all(np.array(err)<[1e-9,1e-9,1e-9,2e-8,2e-6]),err;errs.append(err)
            if model in baseline:assert all(np.array_equal(x,y) for x,y in zip(baseline[model],signature))
            else:baseline[model]=signature
            rows=q['frames'];assert np.isclose(rows[2]['pv_eV'],2*rows[1]['pv_eV']) and np.isclose(rows[2]['enthalpy_eV_atom'],rows[1]['enthalpy_eV_atom']) and abs(rows[1]['internal_pressure_GPa']-expected)>.01
            records[key]={'id':rid,'source':q['source'],'chain':q['chain'],'effective_GPa':expected,'internal_pressure_GPa':[v['internal_pressure_GPa'] for v in rows],'enthalpies_eV_atom':[v['enthalpy_eV_atom'] for v in rows],'max_E_F_stress_H_Pint_errors':np.max(errs,axis=0).tolist(),'assets':len(hs)};atomic_json(d/'check.json',records[key]);print(key,rid,q['source'],expected,flush=True)
        for key in ('fractional-cli','invalid-top','nonperiodic','lj-template-pressure'):
            opts2=dict(par);ins2=dict(ins)
            if key=='fractional-cli':opts2['pressure']=.5
            elif key=='invalid-top':p=w/'bad-top.yaml';p.write_text(yaml.safe_dump({**cfg,'pressure':True}));ins2['config.yaml']=str(p)
            elif key=='nonperiodic':frame=a.copy();frame.pbc=False;p=w/'no-pbc.traj';write(p,frame);ins2['structures.traj']=str(p)
            else:p=w/'bad-lj.yaml';p.write_text('pressure: 1.5\n');ins2[port]=str(p)
            try:v=svc.prepare({**base,'parameters':opts2,'inputs':ins2,'idempotency_key':'bad-pressure-'+key});r=svc.validate(v['id'])
            except ValueError as exc:negative[key]=str(exc);continue
            assert r['validation']['status']=='failed' and not r.get('exit');negative[key]=r['validation']['message']
        atomic_json(o.out/'report.json',{'cases':records,'negative':negative,'exact_SI_eV_per_GPa_A3':EV_A3_PER_GPA})
    finally:svc.close();svc.store.db.close()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('out',type=Path);p.add_argument('--repo',type=Path,required=True);p.add_argument('--declaration',type=Path,required=True);o=p.parse_args();o.out.mkdir(exist_ok=False);main(o)
