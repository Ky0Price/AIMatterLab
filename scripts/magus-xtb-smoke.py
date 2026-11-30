"""Local MAGUS xTB receipt validation with fresh low-level libxtb evaluations, without the ASE wrapper."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import sys
import time

import numpy as np
import yaml
from ase import Atoms
from ase.io import read,write
from ase.units import Bohr,Hartree
from xtb.interface import Calculator
from xtb.utils import get_method,get_solvent

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker'))
from studio_worker.compute.service import Service
from studio_worker.transport.routes import dispatch
from studio_worker.infrastructure.util import atomic_json


def point(a,opts):
    c=Calculator(get_method(opts['method']),a.numbers,a.positions/Bohr,float(a.get_initial_charges().sum()),int(a.get_initial_magnetic_moments().sum()),a.cell.array/Bohr,a.pbc);c.set_verbosity(0);c.set_accuracy(opts['accuracy']);c.set_electronic_temperature(opts['electronic_temperature']);c.set_max_iterations(opts['max_iterations']);c.set_solvent(get_solvent(opts['solvent']));res=c.singlepoint();return res.get_energy()*Hartree,-res.get_gradient()*Hartree/Bohr,res.get_virial()*Hartree/a.get_volume()


def boundary(a,opts):
    a=a.copy();a.pbc=True;energies=[];delta=1e-4
    for sign in (-1,1):
        b=a.copy();cell=b.cell.array.copy();cell[:,0]*=1+sign*delta;b.set_cell(cell,scale_atoms=True);energies.append(point(b,opts)[0])
    api=float(point(a,opts)[2][0,0]);fd=(energies[1]-energies[0])/(2*delta*a.get_volume());return {'api_stress_xx_eV_A3':api,'energy_difference_stress_xx_eV_A3':fd,'strain':delta}


def run(o):
    w=o.output/'inputs';w.mkdir();svc=Service(o.output/'worker',schedule=False);rows=[]
    try:
        dec=json.loads(o.declaration.read_text(encoding='utf-8-sig'));env=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'Molecular libxtb','python':sys.executable,'source_root':str(o.repo),'magus_source':{k:dec[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id'];svc.register_project({'id':'molecular','name':'Independent xTB molecules','policy':{'engines':['magus.calculate'],'environments':[env],'input_roots':[str(w)],'max_seconds':120}})
        a=Atoms('OH2',positions=[[4.9,5,5],[5.95,5,5],[4.65,5.96,5]],cell=[10]*3,pbc=False);b=a.copy();b.positions[1]+=[.08,.04,.02];a.info.update(energy=900.,forces=np.full((3,3),800.),stress=np.full(6,700.),enthalpy=100.);write(w/'neutral.traj',[a,b]);ion=a.copy();ion.set_initial_charges([1.,0.,0.]);ion.set_initial_magnetic_moments([1.,0.,0.]);write(w/'cation.traj',[a,ion]);p=a.copy();p.pbc=True;write(w/'periodic.traj',p)
        for mode,method,solvent,steps,structures in [('scf','GFN1-xTB','None',35,'neutral'),('scf','GFN2-xTB','None',35,'cation'),('scf','GFN2-xTB','water',35,'neutral'),('relax','GFN2-xTB','None',35,'neutral'),('relax','GFN2-xTB','None',1,'neutral')]:
            key=f'{mode}-{method}-{solvent}-{steps}';cfg={'symbols':['O','H'],'formula':[1,2],'MainCalculator':{'calculator':'xtb','jobPrefix':'XTB','mode':'serial','relaxLattice':False,'maxStep':steps,'maxMove':.08,'eps':.015}};opts={'method':method,'accuracy':.05,'solvent':solvent};(w/(key+'.yaml')).write_text(yaml.safe_dump(cfg));(w/(key+'-method.yaml')).write_text(yaml.safe_dump(opts));spec={'engine':'magus.calculate','project_id':'molecular','environment_id':env,'gpu':0,'idempotency_key':key,'max_seconds':120,'parameters':{'mode':mode},'inputs':{'config.yaml':str(w/(key+'.yaml')),'structures.traj':str(w/(structures+'.traj')),'inputFold/XTB/xtb.yaml':str(w/(key+'-method.yaml'))}};draft=svc.prepare(spec);rid=draft['id'];ready=svc.validate(rid);assert ready['status']=='ready',ready['validation'];dispatch(svc,'POST','/api/run/submit',{'run_id':rid});deadline=time.monotonic()+125
            while time.monotonic()<deadline:
                svc.tick();r=svc.store.run(rid)
                if r['status'] in ('succeeded','failed','cancelled'):break
                time.sleep(.2)
            atomic_json(o.output/(key+'-run.json'),r);assert r['status']=='succeeded',(r['status'],r.get('error'),r.get('output_validation'));q=r['output_validation']['xtb'];rt=r['magus_runtime']['xtb'];assert q['runtime']['files']==rt['files'] and q['method']==method and q['options']['solvent']==solvent and q['runtime_version']=='22.1';root=Path(r['directory'])/'results';names=['out.traj','xtb-results.json']+([f'calcFold/XTB/frame-{i:04d}.traj' for i in range(2)] if mode=='relax' else []);col=svc.collect(rid,names);hashes={v['name']:v['sha256'] for v in col['artifacts'] if v['hash_status']=='snapshot'};assert set(names)==hashes.keys() and all(sha256((root/n).read_bytes()).hexdigest()==h for n,h in hashes.items());assert q['trajectory_sha256']==hashes['out.traj'];errors=[]
            final=read(root/'out.traj',':');assert len(final)==2
            for i,(item,report) in enumerate(zip(final,q['frames'])):
                e,f,_=point(item,q['options']);de=abs(e-report['energy_eV']);df=float(np.abs(f-item.info['forces']).max());assert de<1e-5 and df<1e-4,(de,df);assert 'stress' not in item.info and report['stress_eV_A3'] is None;errors.append([de,df])
                if mode=='relax':assert report['force_converged']==(steps>1) and report['steps']>0 and report['max_displacement_A']>.01 and report['history_sha256']==hashes[names[2+i]]
            entries={'run_id':rid,'key':key,'frames':q['frames'],'max_energy_force_errors':np.max(errors,axis=0).tolist(),'libxtb':rt['files']['libxtb'],'api_version':rt['api_version']}
            if len(rows)==0:
                entries['periodic_control']=boundary(final[0],q['options']);c=entries['periodic_control'];assert abs(c['api_stress_xx_eV_A3']-c['energy_difference_stress_xx_eV_A3'])>1e-4;vals=[]
                for sign in (-1,1):
                    moved=final[0].copy();moved.positions[1,0]+=sign*1e-4;vals.append(point(moved,q['options'])[0])
                entries['finite_difference_H_force_x_eV_A']=-(vals[1]-vals[0])/2e-4;assert abs(entries['finite_difference_H_force_x_eV_A']-final[0].info['forces'][1,0])<1e-4
            rows.append(entries);print(key,rid,entries['max_energy_force_errors'],flush=True)
        assert [f['charge_e'] for f in rows[1]['frames']]==[0,1] and [f['unpaired_electrons'] for f in rows[1]['frames']]==[0,1] and abs(rows[1]['frames'][0]['energy_eV']-rows[1]['frames'][1]['energy_eV'])>1 and abs(rows[1]['frames'][0]['energy_eV']-rows[2]['frames'][0]['energy_eV'])>0.01
        rejected={}
        for k in ('periodic','unknown-solvent','nonzero-pressure'):
            changed={**spec,'idempotency_key':'reject-'+k,'parameters':{'mode':'scf','pressure':1 if k=='nonzero-pressure' else 0},'inputs':dict(spec['inputs'])}
            if k=='periodic':changed['inputs']['structures.traj']=str(w/'periodic.traj')
            if k=='unknown-solvent':(w/'unknown.yaml').write_text('solvent: water-misspelled\n');changed['inputs']['inputFold/XTB/xtb.yaml']=str(w/'unknown.yaml')
            d=svc.prepare(changed);v=svc.validate(d['id']);assert v['validation']['status']=='failed' and not v.get('exit'),(k,v);rejected[k]=v['validation'].get('message') or v['validation'].get('output')
        atomic_json(o.output/'report.json',{'environment_id':env,'cases':rows,'rejected':rejected})
    finally:svc.close();svc.store.db.close()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('output',type=Path);p.add_argument('--repo',required=True,type=Path);p.add_argument('--declaration',required=True,type=Path);o=p.parse_args();o.output.mkdir(exist_ok=False);run(o)
