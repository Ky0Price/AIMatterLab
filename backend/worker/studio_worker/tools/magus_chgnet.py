"""Observe the pinned native CHGNETCalculator and its bundled default model. Site moments are magnitudes."""
import hashlib
from importlib.metadata import distribution,version
import json
import os
from pathlib import Path
import sys

import numpy as np

REPORT='chgnet-results.json'
LOADED='chgnet-loaded.json'
MODEL='chgnet/pretrained/0.3.0/chgnet_0.3.0_e29f68s314m37.pth.tar'
MOMENTS='chgnet_magmom_magnitudes_muB'


def digest(p):
    h=hashlib.sha256()
    with Path(p).open('rb') as f:
        for chunk in iter(lambda:f.read(1024*1024),b''):h.update(chunk)
    return h.hexdigest()


def runtime():
    from magus import __file__ as native
    dist=distribution('chgnet');files={str(f):Path(dist.locate_file(f)).resolve(strict=True) for f in dist.files or () if str(f).startswith('chgnet/') and (f.suffix=='.py' or '.so' in f.name)}
    if not {'chgnet/model/dynamics.py','chgnet/model/model.py'}<=files.keys():raise ValueError('Incomplete installed CHGNet implementation')
    files['magus_plugin']=Path(native).resolve().parent/'calculators/chgnet.py';checkpoint=Path(dist.locate_file(MODEL)).resolve(strict=True)
    return {'version':dist.version,'model_version':'0.3.0','checkpoint':str(checkpoint),'sha256':digest(checkpoint),'torch':version('torch'),'ase':version('ase'),'pymatgen':version('pymatgen'),'implementation_sha256':hashlib.sha256(json.dumps({k:digest(v) for k,v in files.items()},sort_keys=True).encode()).hexdigest()}


def inputs(root,cfg,params):
    from ase.io.trajectory import Trajectory
    c=cfg.get('MainCalculator');device=params.get('chgnet_device')
    mode=params.get('mode');allowed={'calculator','jobPrefix','mode','pressure'}
    if mode=='relax':allowed.update(('eps','maxMove','maxStep','relaxLattice'))
    if device not in ('cpu','cuda') or mode not in ('scf','relax') or not isinstance(c,dict) or set(c)-allowed or c.get('calculator')!='chgnet' or c.get('mode')!='serial' or not isinstance(c.get('jobPrefix'),str):
        raise ValueError('Use the bundled CHGNet v0.3.0 potential with a single serial stage, operation and device')
    if mode=='relax':
        if __package__:from .magus_model_relax import settings
        else:from magus_model_relax import settings
        settings(c)
    p=c.get('pressure',params.get('pressure',0))
    if type(p) not in (int,float) or not np.isfinite(p):raise ValueError('Use a finite external pressure in GPa')
    with Trajectory(root/'structures.traj') as frames:
        if not 1<=len(frames)<=1000:raise ValueError('Empty or oversized CHGNet input batch')
        for a in frames:
            if (a.constraints or not a.pbc.all() or a.cell.rank!=3 or not 1<=len(a)<=256 or not np.isfinite(a.positions).all() or not np.isfinite(a.cell.array).all() or not np.all((a.numbers>=1)&(a.numbers<=94))):raise ValueError('CHGNet requires finite unconstrained 3D crystals with supported atomic numbers (1–94)')
    return p


def weights(model,path):
    import torch
    c=torch.load(path,weights_only=True,map_location='cpu')['model']['state_dict'];loaded=model.state_dict();learned=dict(model.named_parameters())
    if (model.version!='0.3.0' or not model.is_intensive or not learned or not learned.keys()<=c.keys() or c.keys()!=loaded.keys() or any(not torch.is_tensor(v) or v.dtype!=loaded[k].dtype or not torch.equal(v,loaded[k].detach().cpu()) for k,v in c.items())):raise ValueError('Native CHGNet weights do not match the installed default checkpoint')
    return {'state_tensors':len(c),'parameter_count':int(model.n_params)}


def allocation(device):
    os.environ.pop('TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD',None);os.environ['TORCH_FORCE_WEIGHTS_ONLY_LOAD']='1';os.environ['CHGNET_DEVICE']=device
    import torch
    visible=os.environ.get('CUDA_VISIBLE_DEVICES','');cuda=device=='cuda'
    if device not in ('cpu','cuda') or (not (visible.isdecimal() and torch.cuda.is_available() and torch.cuda.device_count()==1) if cuda else bool(visible)):raise ValueError('CHGNet device does not match the project allocation')
    return int(visible) if cuda else None


def model_record(engine,device,gpu_id,rt):
    from chgnet.model.dynamics import CHGNetCalculator
    from ase.units import GPa
    import torch
    expected=torch.device('cuda:0' if gpu_id is not None else 'cpu')
    if not isinstance(engine,CHGNetCalculator) or engine.device!=device or any(v.device!=expected for v in engine.model.state_dict().values()) or engine.stress_weight!=GPa:raise ValueError('CHGNet model device or stress conversion differs from the requested calculation')
    return {**weights(engine.model,rt['checkpoint']),'runtime':rt,'device':str(expected),'gpu_id':gpu_id,'device_name':torch.cuda.get_device_name(0) if gpu_id is not None else 'CPU','stress_weight_eV_A3_per_GPa':float(engine.stress_weight)}


def main(device):
    gpu_id=allocation(device)
    from magus.calculators.chgnet import CHGNETCalculator
    from magus.entrypoints.main import main as native
    from magus_cpu_output import publish
    from ase.stress import full_3x3_to_voigt_6_stress
    root=Path.cwd();rt=runtime();original=CHGNETCalculator.scf_;record=[]
    def batch(calc,frames):
        engine=calc.scf_calc;record.append(model_record(engine,device,gpu_id,rt));out=[]
        for source in frames:
            a=source.copy();a.calc=None
            for k in ('energy','enthalpy','forces','stress',MOMENTS):a.info.pop(k,None)
            one=original(calc,[a]);results=engine.results
            if len(one)!=1 or one[0].calc is not None or not all(k in a.info for k in ('energy','enthalpy','forces','stress')) or engine.check_state(a):raise ValueError('CHGNet evaluation did not return this input geometry')
            m=np.asarray(results.get('magmoms'));f=np.asarray(a.info['forces']);s=np.asarray(a.info['stress'])
            if m.shape!=(len(a),) or not np.isfinite(m).all() or np.any(m<0) or not np.array_equal(results['forces'],f) or not np.array_equal(full_3x3_to_voigt_6_stress(results['stress']),s):raise ValueError('CHGNet moment, force or stress labels do not match the evaluated geometry')
            a.info[MOMENTS]=m.astype(float);a.info['energy']=float(a.info['energy']);a.info['enthalpy']=float(a.info['enthalpy']);out.append(a)
        return out
    CHGNETCalculator.scf_=batch
    try:native()
    finally:CHGNETCalculator.scf_=original
    if len(record)!=1 or rt!=runtime():raise ValueError('Missing CHGNet batch or changed checkpoint')
    publish(root/LOADED,json.dumps(record[0],sort_keys=True,allow_nan=False).encode())


def observe(root,cfg,params):
    from ase.io.trajectory import Trajectory
    from ase.units import GPa
    if __package__:from .magus_cpu_output import publish
    else:from magus_cpu_output import publish
    p=inputs(root,cfg,params);loaded=json.loads((root/LOADED).read_bytes());device=params['chgnet_device']
    if loaded['runtime']!=runtime() or loaded['device']!=('cuda:0' if device=='cuda' else 'cpu'):raise ValueError('Different CHGNet runtime or device')
    rows=[]
    with Trajectory(root/'structures.traj') as before,Trajectory(root/'out.traj') as after:
        if len(before)!=len(after):raise ValueError('Incomplete CHGNet batch')
        for i,(a,b) in enumerate(zip(before,after)):
            if not all(np.array_equal(x,y) for x,y in [(a.numbers,b.numbers),(a.positions,b.positions),(a.cell.array,b.cell.array),(a.pbc,b.pbc)]):raise ValueError('CHGNet single-point geometry changed')
            e=float(b.info['energy']);h=float(b.info['enthalpy']);f=np.asarray(b.info['forces']);s=np.asarray(b.info['stress']);m=np.asarray(b.info[MOMENTS]);ref=(e+p*GPa*a.get_volume())/len(a)
            if f.shape!=(len(b),3) or s.shape!=(6,) or m.shape!=(len(b),) or not all(np.isfinite(v).all() for v in (e,h,f,s,m)) or np.any(m<0) or abs(ref-h)>2e-5:raise ValueError('Incomplete CHGNet energies, forces, stress or site moment magnitudes')
            rows.append({'frame':i,'formula':b.get_chemical_formula(),'symbols':b.get_chemical_symbols(),'energy_eV':e,'enthalpy_eV_atom':h,'max_force_eV_A':float(np.linalg.norm(f,axis=1).max()),'stress_eV_A3':s.tolist(),'moment_magnitudes_muB':m.tolist()})
    q={**loaded,'mode':'scf','calculator':'chgnet','stage':cfg['MainCalculator']['jobPrefix'],'pressure_GPa':p,'frames':rows,'config_sha256':digest(root/'config.yaml'),'input_sha256':digest(root/'structures.traj'),'output_sha256':digest(root/'out.traj')};publish(root/REPORT,json.dumps(q,sort_keys=True,allow_nan=False).encode());return q


if __name__=='__main__':
    sys.path.insert(0,str(Path(__file__).resolve().parent));op=sys.argv.pop(1)
    if op=='identity':print(json.dumps(runtime(),sort_keys=True))
    else:main(op)
