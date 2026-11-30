"""Use registered MAGUS jobs, then independently read the collected labels with the low-level TBLite API."""
import argparse,json,sys,time
from pathlib import Path
import numpy as np
import yaml
from ase import Atoms
from ase.io import read,write
from ase.units import Bohr,Hartree,kB
from tblite.interface import Calculator

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker'))
from studio_worker.compute.service import Service
from studio_worker.transport.routes import dispatch
from studio_worker.infrastructure.util import atomic_json


def point(a,method):
    calc=Calculator(method,a.numbers,a.positions/Bohr,0.,0,a.cell.array/Bohr,a.pbc);calc.set('accuracy',.05);calc.set('temperature',300*kB/Hartree);calc.set('verbosity',0);res=calc.singlepoint()
    return float(res['energy']*Hartree),-res['gradient']*Hartree/Bohr,(res['virial']*Hartree/a.get_volume()).flat[[0,4,8,5,2,1]]


def run(o):
    w=o.output/'inputs';w.mkdir(parents=True);svc=Service(o.output/'worker',schedule=False);cases=[]
    try:
        dec=json.loads(o.declaration.read_text(encoding='utf-8-sig'));env=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'Periodic TBLite','python':sys.executable,'source_root':str(o.repo),'magus_source':{k:dec[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id'];svc.register_project({'id':'tblite','name':'Independent semiempirical calculations','policy':{'engines':['magus.calculate'],'environments':[env],'input_roots':[str(w)],'max_seconds':120}})
        a=Atoms('OH2',positions=[[4.9,5,5],[5.95,5,5],[4.65,5.96,5]],cell=[10,10,10],pbc=True);b=a.copy();b.positions[1]+=[.08,.04,.02];b.set_cell([10.1,9.9,10.2]);a.info.update(energy=900.,forces=np.full((3,3),800.),stress=np.full(6,700.),enthalpy=100.);write(w/'water.traj',[a,b]);
        for mode,method,steps in [('scf','GFN1-xTB',50),('scf','GFN2-xTB',50),('relax','GFN2-xTB',50),('relax','GFN2-xTB',1)]:
            key=f'{mode}-{method}-{steps}';cfg={'symbols':['O','H'],'formula':[1,2],'MainCalculator':{'calculator':'tblite','jobPrefix':'TB','mode':'serial','relaxLattice':False,'maxStep':steps,'maxMove':.08,'eps':.015}};(w/(key+'.yaml')).write_text(yaml.safe_dump(cfg));(w/(method+'.yaml')).write_text(yaml.safe_dump({'method':method,'verbosity':0,'accuracy':.05}));spec={'engine':'magus.calculate','project_id':'tblite','environment_id':env,'gpu':0,'idempotency_key':key,'max_seconds':120,'parameters':{'mode':mode,'pressure':2},'inputs':{'config.yaml':str(w/(key+'.yaml')),'structures.traj':str(w/'water.traj'),'inputFold/TB/tblite.yaml':str(w/(method+'.yaml'))}}
            d=svc.prepare(spec);rid=d['id'];atomic_json(o.output/(key+'-draft.json'),d);r=svc.validate(rid);assert r['status']=='ready',r['validation'];dispatch(svc,'POST','/api/run/submit',{'run_id':rid});deadline=time.monotonic()+125
            while time.monotonic()<deadline:
                svc.tick();r=svc.store.run(rid)
                if r['status'] in ('succeeded','failed','cancelled'):break
                time.sleep(.2)
            atomic_json(o.output/(key+'-run.json'),r);assert r['status']=='succeeded',(r['status'],r.get('error'),r.get('output_validation'));q=r['output_validation']['tblite'];assert q['method']==method and len(q['frames'])==2 and q['pressure_GPa']==2
            col=svc.collect(rid,['out.traj','tblite-results.json']+([f'calcFold/TB/frame-{i:04d}.traj' for i in range(2)] if mode=='relax' else []));artifact=next(f for f in col['artifacts'] if f['name']=='out.traj');errors=[]
            import hashlib
            trajectory=Path(r['directory'])/'results'/artifact['name'];assert hashlib.sha256(trajectory.read_bytes()).hexdigest()==artifact['sha256']==q['trajectory_sha256']
            for i,final in enumerate(read(trajectory,':')):
                en,force,stress=point(final,method);err=[abs(en-final.info['energy']),float(abs(force-final.info['forces']).max()),float(abs(stress-final.info['stress']).max())];assert err[0]<1e-6 and err[1]<1e-4 and err[2]<1e-6,err;errors.append(err);row=q['frames'][i]
                if mode=='relax':assert row['steps']>0 and row['max_displacement_A']>.01 and row['energy_eV']<row['initial_energy_eV'] and row['force_converged']==(steps>1),row
            cases.append({'run_id':rid,'mode':mode,'method':method,'step_budget':steps,'frames':q['frames'],'direct_E_F_stress_errors':errors,'runtime_version':q['runtime_version']});print(key,rid,errors,flush=True)
        assert abs(cases[0]['frames'][0]['energy_eV']-cases[1]['frames'][0]['energy_eV'])>1.;atomic_json(o.output/'report.json',{'cases':cases,'environment_id':env})
    finally:svc.close();svc.store.db.close()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('output',type=Path);p.add_argument('--repo',required=True,type=Path);p.add_argument('--declaration',required=True,type=Path);o=p.parse_args();o.output.mkdir(exist_ok=False);run(o)
