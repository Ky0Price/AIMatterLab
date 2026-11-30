"""Pinned MAGUS fixed MatterSim inference. Record the checkpoint actually loaded and the assigned GPU."""
import hashlib
import json
import os
from pathlib import Path
import sys

import numpy as np

REPORT='mattersim-results.json'
LOADED='mattersim-loaded.json'
MODEL='msim_pot.pth'
TEMPLATE='mattersim_setting.yaml'


def digest(p):
    with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest() if hasattr(hashlib,'file_digest') else _stream_digest(f)


def _stream_digest(f):
    h=hashlib.sha256()
    for b in iter(lambda:f.read(1024*1024),b''):h.update(b)
    return h.hexdigest()


def runtime():
    from importlib.metadata import distribution,version
    from magus import __file__ as magus_file
    dist=distribution('mattersim');paths={str(f):Path(dist.locate_file(f)).resolve(strict=True) for f in dist.files or [] if str(f).startswith('mattersim/') and (f.suffix=='.py' or '.so' in f.name)}
    paths['plugin']=Path(magus_file).resolve().parent/'calculators/mattersim.py'
    if 'mattersim/forcefield/potential.py' not in paths:raise ValueError('Missing installed MatterSim calculator source')
    return {'version':dist.version,'torch':version('torch'),'ase':version('ase'),'implementation_sha256':hashlib.sha256(json.dumps({k:digest(p) for k,p in sorted(paths.items())},sort_keys=True).encode()).hexdigest()}


def inputs(root,stage):
    from ase.io.trajectory import Trajectory
    if __package__:from .magus_cpu_input import mapping
    else:from magus_cpu_input import mapping
    folder='inputFold/'+stage+'/';name=folder+MODEL;model=root/name;template=root/folder/TEMPLATE
    if mapping(template,{'potFile'})!={'potFile':name}:raise ValueError('Set potFile to the staged run-relative checkpoint '+name+'; no default model or download')
    if model.resolve()!=model or not model.is_file() or not 0<model.stat().st_size<=128*1024*1024:raise ValueError('Supply a regular MatterSim checkpoint up to 128 MiB')
    with Trajectory(root/'structures.traj') as frames:
        if not 1<=len(frames)<=1000 or any(not a.pbc.all() or a.cell.rank!=3 or a.constraints or not 1<=len(a)<=256 or not np.isfinite(a.positions).all() or not np.isfinite(a.cell.array).all() for a in frames):raise ValueError('Use finite unconstrained periodic structures for MatterSim stress')
    return {'calculator':'mattersim-noselect','stage':stage,'model':name,'sha256':digest(model),'template_sha256':digest(template)}


def verify_weights(model,path):
    import torch
    checkpoint=torch.load(path,weights_only=True,map_location='cpu');supplied=checkpoint['model'];trained=dict(model.named_parameters());loaded=model.state_dict()
    if checkpoint['model_name']!='m3gnet' or not trained or not trained.keys()<=supplied.keys()<=loaded.keys() or any(not torch.is_tensor(v) or v.shape!=loaded[k].shape or not torch.equal(v,loaded[k].detach().cpu()) for k,v in supplied.items()):raise ValueError('Loaded MatterSim parameters do not match the selected checkpoint')
    return {'architecture':checkpoint['model_name'],'learned_tensors':len(trained),'checkpoint_tensors':len(supplied),'runtime_buffers':sorted(loaded.keys()-supplied.keys())}


def main():
    os.environ.pop('TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD',None);os.environ['TORCH_FORCE_WEIGHTS_ONLY_LOAD']='1'
    import torch
    from magus.calculators.mattersim import MSIMNoSelectCalculator
    from magus.entrypoints.main import main as native
    from magus_cpu_input import mapping
    root=Path.cwd();cfg=mapping(root/'config.yaml',None);params=inputs(root,cfg['MainCalculator']['jobPrefix']);gpu=os.environ.get('CUDA_VISIBLE_DEVICES','')
    if not gpu.isdecimal() or not torch.cuda.is_available() or torch.cuda.device_count()!=1:raise ValueError('Allocate one available project GPU for fixed MatterSim inference')
    original=MSIMNoSelectCalculator.scf_;observed=[]
    def single(calc,frames):
        model=calc.scf_calc.potential.model
        if any(v.device!=torch.device('cuda:0') for v in model.parameters()):raise ValueError('MatterSim did not use the allocated GPU')
        observed.append({**verify_weights(model,root/params['model']),'model_sha256':params['sha256'],'runtime':runtime(),'gpu_id':int(gpu),'gpu_name':torch.cuda.get_device_name(0),'device':'cuda:0'})
        batch=[a.copy() for a in frames]
        for a in batch:
            for k in ('energy','forces','stress','enthalpy'):a.info.pop(k,None)
        result=original(calc,batch)
        for a in result:
            if not all(k in a.info for k in ('energy','forces','stress','enthalpy')):raise ValueError('Missing native MatterSim single-point labels')
            # ASE trajectory JSON requires Python scalars for the float32 model outputs.
            for k in ('energy','enthalpy'):a.info[k]=float(a.info[k])
        return result
    MSIMNoSelectCalculator.scf_=single
    try:native()
    finally:MSIMNoSelectCalculator.scf_=original
    if len(observed)!=1 or digest(root/params['model'])!=params['sha256']:raise ValueError('MatterSim batch did not use one unchanged checkpoint')
    with (root/LOADED).open('x') as f:json.dump(observed[0],f,sort_keys=True,allow_nan=False)


def observe(root,cfg,parameters):
    from ase.io.trajectory import Trajectory
    from ase.units import GPa
    if __package__:from .magus_cpu_output import publish
    else:from magus_cpu_output import publish
    calc=cfg['MainCalculator'];src=inputs(root,calc['jobPrefix']);loaded=json.loads((root/LOADED).read_bytes());p=calc.get('pressure',parameters.get('pressure',0));rows=[]
    if loaded['model_sha256']!=src['sha256'] or loaded['device']!='cuda:0' or loaded['runtime']!=runtime():raise ValueError('Different MatterSim checkpoint, device or runtime')
    with Trajectory(root/'structures.traj') as before,Trajectory(root/'out.traj') as after:
        if len(before)!=len(after):raise ValueError('Incomplete MatterSim batch')
        for i,(a,b) in enumerate(zip(before,after)):
            if not all(np.array_equal(v,w) for v,w in [(a.positions,b.positions),(a.numbers,b.numbers),(a.pbc,b.pbc),(a.cell.array,b.cell.array)]):raise ValueError('MatterSim single-point frame or geometry changed')
            e=float(b.info['energy']);h=float(b.info['enthalpy']);force=np.asarray(b.info['forces']);s=np.asarray(b.info['stress']);ref=(e+p*GPa*b.get_volume())/len(b)
            if force.shape!=(len(b),3) or s.shape!=(6,) or not np.isfinite(force).all() or not np.isfinite(s).all() or not np.isfinite([e,h,ref]).all() or abs(ref-h)>1e-5:raise ValueError('Invalid MatterSim energy, forces, stress or pressure enthalpy')
            rows.append({'frame':i,'formula':b.get_chemical_formula(),'energy_eV':e,'enthalpy_eV_atom':h,'max_force_eV_A':float(np.linalg.norm(force,axis=1).max()),'stress_eV_A3':s.tolist()})
    q={**src,**loaded,'mode':'scf','pressure_GPa':p,'frames':rows,'config_sha256':digest(root/'config.yaml'),'input_sha256':digest(root/'structures.traj'),'output_sha256':digest(root/'out.traj')};publish(root/REPORT,json.dumps(q,sort_keys=True,allow_nan=False).encode());return q

if __name__=='__main__':
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    if sys.argv[1:]==['identity']:print(json.dumps(runtime(),sort_keys=True))
    else:main()
