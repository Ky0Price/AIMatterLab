"""Observe the native CHGNet relaxation model, optimizer history and final site-moment magnitudes."""
import json
from pathlib import Path
import sys

import numpy as np

if __package__:
    from . import magus_chgnet as chg, magus_model_relax as relax
    from .magus_cpu_output import publish
else:
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    import magus_chgnet as chg, magus_model_relax as relax
    from magus_cpu_output import publish

REPORT,LOADED=chg.REPORT,chg.LOADED


def moments(engine,atoms):
    from ase.stress import full_3x3_to_voigt_6_stress
    # MAGUS wraps the endpoint and detaches its calculator. Inspect the cached evaluation, without a second model call.
    if atoms.calc is not None or engine.atoms is None or not relax.same_geometry(engine.atoms,atoms):raise ValueError('CHGNet endpoint is not the last evaluated periodic geometry')
    r=engine.results;m=np.asarray(r.get('magmoms'));s=np.asarray(r['stress'])
    if s.shape==(3,3):s=full_3x3_to_voigt_6_stress(s)
    if m.shape!=(len(atoms),) or np.any(m<0) or not np.isfinite(m).all() or float(r['energy'])!=float(atoms.info['energy']) or not np.array_equal(r['forces'],atoms.info['forces']) or not np.array_equal(s,atoms.info['stress']):raise ValueError('CHGNet energy, forces, stress and site moments must come from the same final model evaluation')
    atoms.info[chg.MOMENTS]=m.astype(float)


def main(device):
    gpu=chg.allocation(device)
    from magus.calculators.chgnet import CHGNETCalculator
    from magus.entrypoints.main import main as native
    from magus_cpu_input import mapping
    root=Path.cwd();cfg=mapping(root/'config.yaml',None);rt=chg.runtime();records=[];loaded={}
    chg.inputs(root,cfg,{'chgnet_device':device,'mode':'relax'})
    original=CHGNETCalculator.relax_
    def batch(calc,frames):
        loaded.update(chg.model_record(calc.relax_calc,device,gpu,rt))
        return relax.native_batch(calc,frames,original,cfg['MainCalculator'],records,extra_labels=(chg.MOMENTS,),endpoint=moments)
    CHGNETCalculator.relax_=batch
    try:native()
    finally:del CHGNETCalculator.relax_  # inherited ASECalculator method in the pinned plugin
    if not records or rt!=chg.runtime():raise ValueError('Missing CHGNet relaxation or changed checkpoint')
    publish(root/LOADED,json.dumps({**loaded,'optimizations':records},sort_keys=True,allow_nan=False).encode())


def observe(root,cfg,params,*,archive=None):
    p=chg.inputs(root,cfg,params);calc=cfg['MainCalculator'];stage=calc['jobPrefix'];loaded=json.loads((root/LOADED).read_bytes());records=loaded.pop('optimizations')
    if loaded['runtime']!=chg.runtime() or loaded['device']!=('cuda:0' if params['chgnet_device']=='cuda' else 'cpu'):raise ValueError('CHGNet relaxation runtime, checkpoint or device changed')
    def extra(b,end):
        m=np.asarray(b.info[chg.MOMENTS]);saved=end.calc.results.get('magmoms')
        if m.shape!=(len(b),) or not np.isfinite(m).all() or (m<0).any() or saved is not None and not np.array_equal(m,saved):raise ValueError('Invalid site-moment magnitudes at the native optimizer endpoint')
        return {'symbols':b.get_chemical_symbols(),'moment_magnitudes_muB':m.tolist()}
    q={**loaded,'calculator':'chgnet','stage':stage,**relax.histories(root,stage,calc,p,records,extra=extra),'config_sha256':chg.digest(root/'config.yaml'),'input_sha256':chg.digest(root/'structures.traj'),'output_sha256':chg.digest(root/'out.traj')}
    if archive:q['history_archive']=relax.archive_report(root,q,archive)
    publish(root/REPORT,json.dumps(q,sort_keys=True,allow_nan=False).encode());return q


if __name__=='__main__':main(sys.argv.pop(1))
