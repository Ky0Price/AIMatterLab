"""Run the native ANI1ccx ensemble offline, bind its NeuroChem weights and report member spread."""
import hashlib
from importlib import metadata
import json
from pathlib import Path
import sys

import numpy as np

REPORT = 'ani-results.json'
LOADED = 'ani-loaded.json'
MODEL = 'ani-1ccx_8x'
COEFFICIENTS = 'rHCNO-5.2R_16-3.5A_a4-8.params'
REFERENCE_SHA = '0185c3e79d37fa7c7504c2580eb902d6d9e0e3fb89662937c7244f50afc6effe'
ELEMENTS = ('H', 'C', 'N', 'O')


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def fingerprint(mapping):
    return hashlib.sha256(json.dumps(mapping, sort_keys=True).encode()).hexdigest()


def runtime():
    from magus import __file__ as native
    dist = metadata.distribution('torchani')
    root = Path(dist.locate_file('torchani/resources')).resolve()
    files = [MODEL + '.info', f'{MODEL}/{COEFFICIENTS}', f'{MODEL}/sae_linfit.dat']
    for i in range(8):
        for species in ELEMENTS:
            prefix = f'{MODEL}/train{i}/networks/ANN-{species}.nnf'
            files.extend([prefix, *(f'{prefix}-l{k}.{wb}param' for k in range(1, 5) for wb in 'wb')])
    if any(not (root / n).is_file() or (root / n).stat().st_size == 0 for n in files):
        raise ValueError('Provision the complete ANI-1ccx model-zoo resources in the registered environment before running; no job-time downloads')
    digest = fingerprint({n: sha(root / n) for n in files})
    if digest != REFERENCE_SHA:
        raise ValueError('Installed ANI-1ccx resources differ from the reviewed eight-member release')
    code = {str(p): sha(dist.locate_file(p)) for p in dist.files or () if str(p).startswith('torchani/') and str(p).endswith('.py')}
    code['magus_plugin'] = sha(Path(native).resolve().parent / 'calculators/ani.py')
    return {'model':'ANI-1ccx', 'resources':str(root), 'resource_sha256':digest, 'file_count':len(files), 'implementation_sha256':fingerprint(code), 'torchani':dist.version, 'torch':metadata.version('torch'), 'ase':metadata.version('ase')}


def geometry(a):
    if a.constraints or a.pbc.any() or a.cell.rank != 3 or not np.isfinite(a.cell.array).all() or not np.isfinite(a.positions).all() or not a.get_volume() > 0 or not 1 <= len(a) <= 256:
        raise ValueError('Use unconstrained nonperiodic molecules in a finite full-rank box; its volume normalizes the reported stress')
    if not set(a.get_chemical_symbols()) <= set(ELEMENTS) or np.any(a.get_initial_charges()) or np.any(a.get_initial_magnetic_moments()) or any(a.info.get(k,0)!=0 for k in ('charge','spin')):
        raise ValueError('ANI-1ccx takes H/C/N/O coordinates without charge or spin inputs')


def inputs(root, cfg, params):
    from ase.io.trajectory import Trajectory
    if __package__:from .magus_cpu_input import mapping
    else:from magus_cpu_input import mapping
    c=cfg['MainCalculator']; template=root/'inputFold'/c['jobPrefix']/'ani.yaml'
    if params.get('mode')!='scf' or c.get('mode')!='serial' or c.get('calculator')!='ani' or set(c)-{'jobPrefix','mode','calculator','pressure'} or any(x not in (None,0) for x in (c.get('pressure'),params.get('pressure'),cfg.get('pressure'))):
        raise ValueError('Use the native ANI-1ccx serial single-point calculation at zero pressure')
    mapping(template,set())  # Upstream reads this file but does not use its contents to select a model.
    active=set()
    with Trajectory(root/'structures.traj') as traj:
        if not 1<=len(traj)<=256:raise ValueError('Use one to 256 molecular frames for this ensemble')
        for a in traj:geometry(a);active.update(a.get_chemical_symbols())
    if active != set(cfg.get('symbols',[])):raise ValueError('Match configured species to the elements in the ANI batch')
    return {'stage':c['jobPrefix'],'active_elements':sorted(active),'template_sha256':sha(template)}


def bind_weights(model, root):
    import torch
    if list(model.species)!=list(ELEMENTS) or len(model)!=8 or getattr(model,'periodic_table_index',True):raise ValueError('Unexpected ANI species mapping or ensemble size')
    count=0; size=0
    for i,member in enumerate(model.neural_networks):
        for symbol in ELEMENTS:
            for k in range(4):
                layer=member[symbol][2*k]
                for tensor,wb in [(layer.weight,'w'),(layer.bias,'b')]:
                    file=root/MODEL/f'train{i}/networks/ANN-{symbol}.nnf-l{k+1}.{wb}param'
                    if tensor.device.type!='cpu' or tensor.dtype!=torch.float32 or not np.array_equal(tensor.detach().numpy().ravel(),np.fromfile(file,'<f4')):raise ValueError('Loaded ANI neural parameters differ from the model-zoo weights')
                    count+=1;size+=tensor.numel()
    if size!=sum(t.numel() for t in model.parameters()):raise ValueError('Unaccounted ANI parameters')
    return {'learned_tensors':count,'parameter_count':size}


def main():
    import torch
    from ase.units import Hartree
    from magus.calculators.ani import ANICalculator
    from magus.entrypoints.main import main as native
    from magus_cpu_output import publish
    from magus_cpu_input import mapping
    root=Path.cwd();rt=runtime();inputs(root,mapping(root/'config.yaml',None),{'mode':'scf'});original=ANICalculator.scf_;record=[]
    def batch(calc,frames):
        model=calc.scf_calc.model;weights=bind_weights(model,Path(rt['resources']));labels=[];out=[]
        for a in frames:
            b=a.copy();b.calc=None
            for k in ('energy','forces','stress','enthalpy','ani_member_energies_eV'):b.info.pop(k,None)
            b=original(calc,[b])[0]
            if not all(k in b.info for k in ('energy','forces','stress','enthalpy')):raise ValueError('Native ANI single point did not produce complete labels')
            idx=model.species_to_tensor(b.get_chemical_symbols()).unsqueeze(0);xyz=torch.tensor(b.positions,dtype=calc.scf_calc.dtype).unsqueeze(0)
            with torch.no_grad():energies=(model.members_energies((idx,xyz)).energies[:,0]*Hartree).numpy()
            if energies.shape!=(8,) or not np.isfinite(energies).all() or abs(energies.mean()-b.info['energy'])>2e-5:raise ValueError('Native energy differs from the eight ANI members')
            b.info['ani_member_energies_eV']=energies;labels.append(energies.tolist());out.append(b)
        record.append({**weights,'member_energies_eV':labels,'runtime':rt});return out
    ANICalculator.scf_=batch
    try:native()
    finally:ANICalculator.scf_=original
    if len(record)!=1 or rt!=runtime():raise ValueError('Incomplete ANI calculation or resource change')
    publish(root/LOADED,json.dumps(record[0],sort_keys=True,allow_nan=False).encode())


def observe(root,cfg,params):
    from ase.io.trajectory import Trajectory
    from magus_cpu_output import publish
    pre=inputs(root,cfg,params);ld=json.loads((root/LOADED).read_bytes());rt=runtime();rows=[]
    if ld['runtime']!=rt or ld['learned_tensors']!=256 or ld['parameter_count']!=2613280:raise ValueError('ANI ensemble weights or tensor count differ')
    with Trajectory(root/'structures.traj') as before,Trajectory(root/'out.traj') as after:
        for i,(a,b,m) in enumerate(zip(before,after,ld['member_energies_eV'],strict=True)):
            m=np.asarray(m);f=np.asarray(b.info['forces']);s=np.asarray(b.info['stress']);e=float(b.info['energy']);h=float(b.info['enthalpy'])
            if any(not np.array_equal(x,y) for x,y in [(a.numbers,b.numbers),(a.positions,b.positions),(a.cell.array,b.cell.array),(a.pbc,b.pbc)]) or m.shape!=(8,) or f.shape!=(len(a),3) or s.shape!=(6,) or not all(np.isfinite(x).all() for x in (m,f,s,[e,h])) or not np.array_equal(m,b.info['ani_member_energies_eV']) or abs(m.mean()-e)>2e-5 or abs(h-e/len(a))>1e-7:raise ValueError('Changed ANI input geometry or inconsistent molecular labels')
            rows.append({'frame':i,'formula':a.get_chemical_formula(),'energy_eV':e,'max_force_eV_A':float(np.linalg.norm(f,axis=1).max()),'box_volume_A3':a.get_volume(),'stress_eV_A3':s.tolist(),'member_energies_eV':m.tolist(),'sample_sd_eV':float(m.std(ddof=1))})
    q={**pre,'runtime':rt,'mode':'scf','calculator':'ani','device':'cpu','learned_tensors':ld['learned_tensors'],'parameter_count':ld['parameter_count'],'frames':rows,'config_sha256':sha(root/'config.yaml'),'input_sha256':sha(root/'structures.traj'),'output_sha256':sha(root/'out.traj')};publish(root/REPORT,json.dumps(q,sort_keys=True,allow_nan=False).encode());return q

if __name__=='__main__':
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    if sys.argv[1:]==['identity']:print(json.dumps(runtime(),sort_keys=True))
    else:main()
