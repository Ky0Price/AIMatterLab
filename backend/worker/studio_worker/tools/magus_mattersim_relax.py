"""Observe native MAGUS MatterSim relaxation with the same optimizer evidence as other fixed models."""
import json
import os
from pathlib import Path
import sys

if __package__:
    from . import magus_mattersim as ms
    from .magus_model_relax import settings,same_geometry,opt_norm,native_batch,histories,archive_report
    from .magus_cpu_output import publish
else:
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    import magus_mattersim as ms
    from magus_model_relax import settings,same_geometry,opt_norm,native_batch,histories,archive_report
    from magus_cpu_output import publish

LOADED=ms.LOADED
REPORT=ms.REPORT


def main():
    os.environ.pop('TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD',None);os.environ['TORCH_FORCE_WEIGHTS_ONLY_LOAD']='1'
    import torch
    from magus.calculators.mattersim import MSIMNoSelectCalculator
    from magus.entrypoints.main import main as native
    from magus_cpu_input import mapping
    root=Path.cwd();calc_cfg=mapping(root/'config.yaml',None)['MainCalculator'];src=ms.inputs(root,calc_cfg['jobPrefix']);gpu=os.environ.get('CUDA_VISIBLE_DEVICES','')
    if not gpu.isdecimal() or not torch.cuda.is_available() or torch.cuda.device_count()!=1:raise ValueError('MatterSim relaxation requires one assigned GPU')
    original=MSIMNoSelectCalculator.relax_;records=[];loaded={}
    def batch(calc,frames,*args,**kwargs):
        model=calc.relax_calc.potential.model
        if any(v.device!=torch.device('cuda:0') for v in model.parameters()):raise ValueError('MatterSim checkpoint did not load on the assigned GPU')
        loaded.update(ms.verify_weights(model,root/src['model']),model_sha256=src['sha256'],runtime=ms.runtime(),gpu_id=int(gpu),gpu_name=torch.cuda.get_device_name(0),device='cuda:0')
        return native_batch(calc,frames,original,calc_cfg,records)
    MSIMNoSelectCalculator.relax_=batch
    try:native()
    finally:MSIMNoSelectCalculator.relax_=original
    if not records or ms.digest(root/src['model'])!=src['sha256']:raise ValueError('Missing MatterSim optimization or changed model')
    publish(root/LOADED,json.dumps({**loaded,'optimizations':records},sort_keys=True,allow_nan=False).encode())


def observe(root,cfg,parameters,*,archive=None):
    calc=cfg['MainCalculator'];stage=calc['jobPrefix'];p=calc.get('pressure',parameters.get('pressure',0));src=ms.inputs(root,stage)
    loaded=json.loads((root/LOADED).read_bytes());records=loaded.pop('optimizations')
    if loaded['model_sha256']!=src['sha256'] or loaded['device']!='cuda:0' or loaded['runtime']!=ms.runtime():raise ValueError('Different MatterSim relaxation model, device or runtime')
    q={**src,**loaded,**histories(root,stage,calc,p,records),'config_sha256':ms.digest(root/'config.yaml'),'input_sha256':ms.digest(root/'structures.traj'),'output_sha256':ms.digest(root/'out.traj')}
    if archive:q['history_archive']=archive_report(root,q,archive)
    publish(root/REPORT,json.dumps(q,sort_keys=True,allow_nan=False).encode());return q

if __name__=='__main__':main()
