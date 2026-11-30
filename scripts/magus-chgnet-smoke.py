"""Exercise the authorized native CHGNet CPU/GPU route; compare to a separately loaded potential on CPU."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import sys
import time

import numpy as np
import yaml
from ase.build import bulk
from ase.io import read,write
from ase.units import GPa
from pymatgen.core import Structure

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker'))
from studio_worker.compute.service import Service
from studio_worker.transport.routes import dispatch
from studio_worker.infrastructure.util import atomic_json


def verify(q,root):
    from chgnet.model.model import CHGNet
    import torch
    # Bypass the ASE calculator and MAGUS entirely. The low-level model returns eV/atom and GPa.
    ckpt=torch.load(q['runtime']['checkpoint'],map_location='cpu',weights_only=True);net=CHGNet.from_dict(ckpt['model'],mlp_out_bias=False,version='0.3.0').eval();assert next(net.parameters()).device.type=='cpu';data=read(root/'out.traj',':');assert len(data)==len(q['frames'])==4;errors=[]
    def predict(a,task='efsm'):
        s=Structure(a.cell.array,a.get_chemical_symbols(),a.get_scaled_positions(wrap=False));return net.predict_structure(s,task=task)
    for a,row in zip(data,q['frames']):
        pred=predict(a);e=float(pred['e'])*len(a);f=pred['f'];s=np.asarray(pred['s'],dtype=float);stress=((s+s.T)*.5).flat[[0,4,8,5,2,1]]*GPa;m=np.atleast_1d(pred['m']);err=np.array([abs(e-row['energy_eV']),np.max(np.abs(f-np.asarray(a.info['forces']))),np.max(np.abs(stress-row['stress_eV_A3'])),np.max(np.abs(m-row['moment_magnitudes_muB']))]);assert np.all(err<[6e-5,1e-4,.001*GPa,2e-5]),err;errors.append(err);assert abs((e+q['pressure_GPa']*GPa*a.get_volume())/len(a)-row['enthalpy_eV_atom'])<2e-5
    first,permuted,doubled,strained=q['frames'];assert np.allclose(first['moment_magnitudes_muB'][::-1],permuted['moment_magnitudes_muB'],atol=2e-5,rtol=0) and np.allclose(first['moment_magnitudes_muB']*2,doubled['moment_magnitudes_muB'],atol=2e-5,rtol=0);assert np.allclose(data[0].info['forces'][::-1],data[1].info['forces'],atol=6e-5,rtol=0);assert abs(2*first['energy_eV']-doubled['energy_eV'])<5e-5 and abs(strained['energy_eV']-first['energy_eV'])>.001 and first['moment_magnitudes_muB'][0]>1 and first['moment_magnitudes_muB'][1]<1
    a=data[0];delta=.0015;diff=[];expected=[a.info['forces'][0,0],first['stress_eV_A3'][0],first['stress_eV_A3'][3]]
    for component in range(3):
        vals=[]
        for sign in (-1,1):
            b=a.copy()
            if component==0:b.positions[0,0]+=sign*delta
            else:
                t=np.eye(3)
                if component==1:t[0,0]+=sign*delta
                else:t[1,2]=t[2,1]=sign*delta/2
                b.set_cell(a.cell.array@t,scale_atoms=True)
            vals.append(float(predict(b,'e')['e'])*len(b))
        diff.append((vals[1]-vals[0])/(2*delta)*(-1 if component==0 else 1/a.get_volume()))
    assert min(map(abs,expected))>.001 and np.all(np.abs(np.array(expected)-diff)<[.009,.0006,.0006]),(expected,diff)
    return {'max_E_F_stress_moment_errors':np.max(errors,axis=0).tolist(),'fd_delta':delta,'fd_Fx_sigmaXX_sigmaYZ':diff,'native_Fx_sigmaXX_sigmaYZ':list(map(float,expected)),'cpu_reference':'CHGNet.from_dict/predict_structure; separate CPU model','doubled_energy_error_eV':abs(2*first['energy_eV']-doubled['energy_eV'])}


def main(o):
    w=o.out/'inputs';w.mkdir();svc=Service(o.out/'worker',schedule=False);jobs={};negative={}
    try:
        dec=json.loads(o.declaration.read_text(encoding='utf-8-sig'));env=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'Native CHGNet CPU and CUDA','python':sys.executable,'source_root':str(o.repo),'magus_source':{k:dec[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id'];svc.register_project({'id':'feox','name':'FeO local site moments','policy':{'engines':['magus.calculate'],'environments':[env],'gpus':[0],'input_roots':[str(w)],'max_seconds':160}});cfg={'symbols':['Fe','O'],'formula':[1,1],'MainCalculator':{'calculator':'chgnet','jobPrefix':'CG','mode':'serial','pressure':3}};conf=w/'FeO.yaml';conf.write_text(yaml.safe_dump(cfg));src=w/'FeO.traj';a=bulk('FeO','rocksalt',a=4.32);a.set_cell(a.cell.array@np.array([[1.02,.012,0],[.012,1.,.04],[0,.04,.986]]),scale_atoms=True);a.positions[0]+=[.07,-.03,.047];b=a[::-1];c=a.repeat((2,1,1));d=a.copy();d.set_cell(a.cell.array*1.04,scale_atoms=True);a.info.update(energy=123.,forces=np.ones((2,3))*77,stress=np.ones(6)*11,enthalpy=42.,chgnet_magmom_magnitudes_muB=[-123.,-100.]);write(src,[a,b,c,d]);spec={'engine':'magus.calculate','gpu':0,'project_id':'feox','environment_id':env,'max_seconds':160,'inputs':{'config.yaml':str(conf),'structures.traj':str(src)}}
        for device in ('cpu','cuda'):
            folder=o.out/device;folder.mkdir();params={'chgnet_device':device,'mode':'scf'}
            if o.recheck:
                srcdir=o.recheck/device;r=json.loads((srcdir/'run.json').read_bytes());col=json.loads((srcdir/'collection.json').read_bytes());q=r['output_validation']['chgnet'];root=Path(r['directory'])/'results';assert r['status']=='succeeded' and r['parameters']==params and q['device']==('cpu' if device=='cpu' else 'cuda:0') and q['gpu_id']==(None if device=='cpu' else 0) and sha256(Path(q['runtime']['checkpoint']).read_bytes()).hexdigest()==q['runtime']['sha256'];hs={x['name']:x['sha256'] for x in col['artifacts'] if x['hash_status']=='snapshot'};assert len(hs)==3 and all(sha256((root/n).read_bytes()).hexdigest()==h for n,h in hs.items());checks=verify(q,root);jobs[device]={'run_id':r['id'],'runtime':q['runtime'],'state_tensors':q['state_tensors'],'parameter_count':q['parameter_count'],'device':q['device_name'],'frames':q['frames'],'checks':checks,'source':str(srcdir)};atomic_json(folder/'checks.json',checks);print(device,r['id'],checks,flush=True);continue
            draft=svc.prepare({**spec,'parameters':params,'idempotency_key':'FeO-'+device});rid=draft['id'];ready=svc.validate(rid);atomic_json(folder/'draft.json',ready);assert ready['status']=='ready',ready['validation'];dispatch(svc,'POST','/api/run/submit',{'run_id':rid});deadline=time.monotonic()+170
            while time.monotonic()<deadline:
                svc.tick();r=svc.store.run(rid)
                if r['status'] in ('succeeded','failed','cancelled'):break
                time.sleep(.2)
            atomic_json(folder/'run.json',r);assert r['status']=='succeeded',(rid,r.get('error'),r.get('exit'),r.get('output_validation'));q=r['output_validation']['chgnet'];root=Path(r['directory'])/'results';col=svc.collect(rid,['chgnet-loaded.json','chgnet-results.json','out.traj']);hs={x['name']:x['sha256'] for x in col['artifacts'] if x['hash_status']=='snapshot'};assert len(hs)==3 and all(sha256((root/n).read_bytes()).hexdigest()==h for n,h in hs.items());assert q['runtime']['sha256']==sha256(Path(q['runtime']['checkpoint']).read_bytes()).hexdigest() and q['gpu_id']==(None if device=='cpu' else 0) and q['device']==('cpu' if device=='cpu' else 'cuda:0');atomic_json(folder/'collection.json',col);checks=verify(q,root);jobs[device]={'run_id':rid,'runtime':q['runtime'],'state_tensors':q['state_tensors'],'parameter_count':q['parameter_count'],'device':q['device_name'],'frames':q['frames'],'checks':checks};atomic_json(folder/'checks.json',checks);print(device,rid,checks,flush=True)
        for key,override in [('unauthorized',{'gpu':1}),('unbound-device',{'parameters':{'chgnet_device':'auto','mode':'relax'}}),('unbound-model',{'inputs':{**spec['inputs'],'inputFold/CG/nep.txt':str(conf)}})]:
            try:svc.prepare({**spec,'idempotency_key':key,'parameters':params,**override})
            except (ValueError,PermissionError) as exc:negative[key]=str(exc)
            else:raise AssertionError(key)
        for key in ['wrong-plugin','nonperiodic','unsupported-element']:
            ins=dict(spec['inputs'])
            if key=='wrong-plugin':fname=w/'emt.yaml';fname.write_text(yaml.safe_dump({**cfg,'MainCalculator':{**cfg['MainCalculator'],'calculator':'emt'}}));ins['config.yaml']=str(fname)
            else:
                inv=a.copy()
                if key=='nonperiodic':inv.pbc[2]=False
                else:inv.numbers[0]=95
                fname=w/(key+'.traj');write(fname,inv);ins['structures.traj']=str(fname)
            bad=svc.prepare({**spec,'parameters':params,'idempotency_key':key,'inputs':ins});r=svc.validate(bad['id']);assert r['validation']['status']=='failed' and not r.get('exit');negative[key]=r['validation']['message']
        atomic_json(o.out/'report.json',{'cases':jobs,'negative':negative})
    finally:svc.close();svc.store.db.close()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('out',type=Path);p.add_argument('--recheck',type=Path,help='Read finished and collected jobs; do not submit again');p.add_argument('--declaration',type=Path,required=True);p.add_argument('--repo',type=Path,required=True);o=p.parse_args();o.out.mkdir(exist_ok=False);main(o)
