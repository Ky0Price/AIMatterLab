"""Native MAGUS molecular xTB (xtb-python/libxtb), distinct from TBLite. Read only energy and forces."""
import hashlib
import inspect
import json
from pathlib import Path
import sys

import numpy as np

REPORT = 'xtb-results.json'


def digest(path):
    with path.open('rb') as stream:
        h = hashlib.sha256()
        for chunk in iter(lambda: stream.read(1 << 20), b''): h.update(chunk)
    return h.hexdigest()


def runtime():
    from importlib.metadata import distribution
    import _cffi_backend, ase, xtb._libxtb, xtb.libxtb
    from magus.calculators.xtb import XTBCalculator
    from xtb.ase.calculator import XTB
    dist = distribution('xtb')
    paths = {str(p):Path(dist.locate_file(p)).resolve(strict=True) for p in dist.files or []
             if str(p).startswith(('xtb/','xtb.libs/')) and (p.suffix=='.py' or '.so' in p.name)}
    paths.update(plugin=Path(inspect.getfile(XTBCalculator)),ase_wrapper=Path(inspect.getfile(XTB)),
                 native_extension=Path(xtb._libxtb.__file__),cffi_backend=Path(_cffi_backend.__file__))
    # The API version is not the underlying scientific library version. Record the loaded ELF, including non-wheel installations.
    loaded = {Path(line.split(None,5)[-1]).resolve(strict=True) for line in Path('/proc/self/maps').read_text().splitlines()
              if len(line.split(None,5))==6 and Path(line.split(None,5)[-1]).name.startswith(('libxtb.so','libxtb-'))}
    if len(loaded)!=1:raise ValueError('Cannot identify one loaded libxtb shared library in the selected interpreter')
    paths['libxtb'] = loaded.pop()
    return {'version':dist.version,'api_version':xtb.libxtb.get_api_version(),'ase_version':ase.__version__,
            'files':{k:{'path':str(p.resolve(strict=True)),'sha256':digest(p)} for k,p in sorted(paths.items())}}


def settings(root, stage):
    from xtb.ase.calculator import XTB
    from xtb.utils import get_solvent
    if __package__:from .magus_cpu_input import mapping
    else:from magus_cpu_input import mapping
    p=root/'inputFold'/stage/'xtb.yaml'; options=mapping(p,set(XTB.default_parameters));effective={**XTB.default_parameters,**options}
    if effective['method'] not in ('GFN1-xTB','GFN2-xTB'):raise ValueError('Select GFN1-xTB or GFN2-xTB for the molecular xTB calculation')
    sol=effective['solvent']
    if not isinstance(sol,str) or sol.lower()!='none' and get_solvent(sol) is None:raise ValueError('Unknown xTB solvent; use None or a supported solvent name')
    for key in ('accuracy','electronic_temperature'):
        v=effective[key]
        if type(v) not in (int,float) or not np.isfinite(v) or v<=0:raise ValueError('Expected a finite positive xTB '+key)
    if type(effective['cache_api']) is not bool or type(effective['max_iterations']) is not int or effective['max_iterations']<1:raise ValueError('Invalid xTB cache or iteration option')
    return {'calculator':'xtb','stage':stage,'method':effective['method'],'options':effective,'template_sha256':digest(p)}


def electronic_state(a):
    if a.pbc.any():raise ValueError('Use nonperiodic molecules for xtb; periodic virial/stress is not validated')
    if a.cell.rank!=3 or not np.isfinite(a.cell.array).all() or not np.isfinite(a.positions).all() or a.constraints:
        raise ValueError('Supply finite unconstrained molecular coordinates with a full-rank, nonperiodic box for native MAGUS')
    charge=a.get_initial_charges().sum();spin=a.get_initial_magnetic_moments()
    if spin.shape!=(len(a),) or not np.isfinite(spin).all() or not np.isfinite(charge):raise ValueError('Invalid initial molecular charge or spin')
    uhf=float(spin.sum());electrons=int(a.numbers.sum())-round(float(charge))
    if abs(charge-round(float(charge)))>1e-8 or abs(uhf-round(uhf))>1e-8 or not 0<=round(uhf)<=electrons or (electrons-round(uhf))%2:
        raise ValueError('Specify integral total charge and an electron-compatible number of unpaired electrons using ASE initial charges and magmoms')
    return {'charge_e':round(float(charge)),'unpaired_electrons':round(uhf)}


def inputs(root,stage,pressure):
    from ase.io.trajectory import Trajectory
    if pressure!=0:raise ValueError('Use zero pressure for nonperiodic xTB molecules; the box is not a thermodynamic volume')
    out=settings(root,stage)
    with Trajectory(root/'structures.traj') as frames:
        if not 1<=len(frames)<=1000:raise ValueError('Invalid molecular xTB frame count')
        out['electronic_states']=[electronic_state(a) for a in frames]
    return out


def labels(a):
    e=float(a.info['energy']);f=np.asarray(a.info['forces'])
    if not np.isfinite(e) or f.shape!=(len(a),3) or not np.isfinite(f).all() or 'stress' in a.info:raise ValueError('Invalid molecular xTB labels')
    return e,f


def main():
    from magus.calculators.xtb import XTBCalculator
    from magus.entrypoints.main import main as native
    from xtb.ase.calculator import XTB
    scf,relax=XTBCalculator.scf_,XTBCalculator.relax_
    def batch(calc,frames,ionic):
        out=[]
        for i,frame in enumerate(frames):
            a=frame.copy();a.calc=None;electronic_state(a)
            for k in ('energy','enthalpy','forces','stress','charges','dipole'):a.info.pop(k,None)
            # Do not reuse a cached wavefunction from a different frame. The pinned native plugin initializes its calculators from xtb.yaml.
            if ionic:
                calc.relax_calc=XTB(**dict(calc.relax_calc.parameters));one=relax(calc,[a],trajname=f'frame-{i:04d}.traj',logfile=f'frame-{i:04d}.log')
            else:
                calc.scf_calc=XTB(**dict(calc.scf_calc.parameters));one=scf(calc,[a])
            if len(one)!=1:raise ValueError(f'xTB returned no result for frame {i}')
            labels(one[0]);out.extend(one)
        return out
    XTBCalculator.scf_=lambda c,a:batch(c,a,False);XTBCalculator.relax_=lambda c,a:batch(c,a,True)
    try:native()
    finally:XTBCalculator.scf_=scf;XTBCalculator.relax_=relax


def observe(root,cfg,params):
    from ase.io.trajectory import Trajectory
    if __package__:from .magus_cpu_output import identity,publish
    else:from magus_cpu_output import identity,publish
    calc=cfg['MainCalculator'];stage=calc['jobPrefix'];mode=params.get('mode','relax');opts=inputs(root,stage,calc.get('pressure',params.get('pressure',0)));rows=[]
    def same(a,b):return np.array_equal(a.numbers,b.numbers) and np.array_equal(a.pbc,b.pbc) and np.allclose(a.cell,b.cell,atol=1e-10,rtol=0) and np.allclose(a.positions,b.positions,atol=1e-8,rtol=0)
    with Trajectory(root/'structures.traj') as before, Trajectory(root/'out.traj') as after:
        if len(after)!=len(before):raise ValueError('Incomplete native molecular xTB batch')
        for i,(a,b) in enumerate(zip(before,after)):
            state=electronic_state(a);energy,force=labels(b);fmax=float(np.linalg.norm(force,axis=1).max());moved=float(np.linalg.norm(a.positions-b.positions,axis=1).max())
            if electronic_state(b)!=state or not np.array_equal(a.numbers,b.numbers) or not np.allclose(a.cell,b.cell,rtol=0,atol=1e-10) or not np.isclose(b.info['enthalpy'],energy/len(b),rtol=0,atol=1e-8):raise ValueError('xTB output changed species, cell, electronic state or zero-pressure energy per atom')
            row={'frame':i,**state,'energy_eV':energy,'max_force_eV_A':fmax,'max_displacement_A':moved,'stress_eV_A3':None}
            if mode=='scf':
                if not same(a,b):raise ValueError('xTB single-point coordinates changed')
            else:
                path=root/'calcFold'/stage/f'frame-{i:04d}.traj';meta=identity(path,root)
                with Trajectory(path) as hist:
                    if not 1<=len(hist)<=calc.get('maxStep',100)+1 or not same(a,hist[0]) or not same(b,hist[-1]):raise ValueError('Mismatched xTB optimizer history')
                    end=hist[-1]
                    if not np.isclose(end.get_potential_energy(),energy,rtol=0,atol=1e-8) or not np.allclose(end.get_forces(),force,rtol=0,atol=1e-8):raise ValueError('xTB endpoint differs from optimizer evaluation')
                    eps=calc.get('eps',.05);row.update(steps=len(hist)-1,force_converged=fmax<eps,force_threshold_eV_A=eps,history_sha256=meta['sha256'])
            rows.append(row)
    rt=runtime();report={**opts,'mode':mode,'runtime':rt,'runtime_version':rt['version'],'stress_status':'not_applicable_nonperiodic','frames':rows,'trajectory_sha256':digest(root/'out.traj'),'input_sha256':digest(root/'structures.traj'),'config_sha256':digest(root/'config.yaml')};publish(root/REPORT,json.dumps(report,sort_keys=True,allow_nan=False).encode());return report


if __name__=='__main__':
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    if sys.argv[1:]==['identity']:print(json.dumps(runtime(),sort_keys=True))
    else:main()
