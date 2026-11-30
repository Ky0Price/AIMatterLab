"""Native MAGUS/TBLite batch calculation. Never substitute ASE EMT or an external xtb CLI."""
import hashlib
import json
from pathlib import Path
import sys

import numpy as np

REPORT='tblite-results.json'


def digest(path):
    h=hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda:stream.read(1024*1024),b''):h.update(chunk)
    return h.hexdigest()


def runtime():
    from importlib.metadata import distribution
    import _cffi_backend,ase,tblite.ase,tblite.library
    from magus.calculators import _load_calculator
    from inspect import getfile
    dist=distribution('tblite');plugin=_load_calculator('tblite')
    paths={str(p):Path(dist.locate_file(p)).resolve(strict=True) for p in dist.files or [] if ('.so' in p.name or p.suffix=='.py') and str(p).startswith(('tblite/','tblite.libs/'))}
    paths.update(plugin=Path(getfile(plugin)).resolve(),cffi_backend=Path(_cffi_backend.__file__).resolve(),ase_wrapper=Path(tblite.ase.__file__).resolve(),native_extension=Path(sys.modules['tblite._libtblite'].__file__).resolve())
    return {'version':dist.version,'api_version':'.'.join(map(str,tblite.library.get_version())),'ase_version':ase.__version__,'files':{k:{'path':str(p),'sha256':digest(p)} for k,p in sorted(paths.items())}}


def template(path):
    from tblite.ase import TBLite
    if __package__:from .magus_cpu_input import mapping
    else:from magus_cpu_input import mapping
    # ASE's own Calculator accepts generic restart/directory/label kwargs. Only scientific parameters belong here.
    options=mapping(path,set(TBLite.default_parameters)-{'xtb_config'})
    json.dumps(options,allow_nan=False)
    calc=TBLite(**options)
    return options,calc.parameters.method


def inputs(root,stage):
    path=root/'inputFold'/stage/'tblite.yaml';options,method=template(path)
    return {'calculator':'tblite','stage':stage,'method':method,'options':options,'template_sha256':digest(path),'runtime_version':runtime()['version']}


def displacement(a,b):
    delta=(b.positions-a.positions)@np.linalg.inv(a.cell.array);delta[:,a.pbc]-=np.rint(delta[:,a.pbc]);return float(np.linalg.norm(delta@a.cell.array,axis=1).max())


def labels(atoms):
    e=float(atoms.info['energy']);f=np.asarray(atoms.info['forces']);s=np.asarray(atoms.info['stress']) if atoms.pbc.any() else None
    if not np.isfinite(e) or f.shape!=(len(atoms),3) or not np.isfinite(f).all() or s is not None and (s.shape!=(6,) or not np.isfinite(s).all()):raise ValueError('Incomplete native TBLite labels')
    return e,f,s


def main():
    from magus.calculators.tblite import TBLiteCalculator
    from magus.entrypoints.main import main as native
    original_scf=TBLiteCalculator.scf_;original_relax=TBLiteCalculator.relax_
    def batch(calc,frames,mode):
        result=[]
        for i,a in enumerate(frames):
            source=a.copy();source.calc=None
            # The native ASE single-point loop catches calculation exceptions. Never return labels inherited from the input.
            for k in ('energy','forces','stress','enthalpy'):source.info.pop(k,None)
            if mode=='scf':out=original_scf(calc,[source])
            else:out=original_relax(calc,[source],logfile=f'frame-{i:04d}.log',trajname=f'frame-{i:04d}.traj')
            if len(out)!=1:raise RuntimeError(f'TBLite did not return {mode} frame {i}')
            labels(out[0]);result.extend(out)
        return result
    TBLiteCalculator.scf_=lambda c,a:batch(c,a,'scf');TBLiteCalculator.relax_=lambda c,a:batch(c,a,'relax')
    try:native()
    finally:TBLiteCalculator.scf_=original_scf;TBLiteCalculator.relax_=original_relax


def observe(root,config,parameters):
    from ase.io.trajectory import Trajectory
    from ase.units import GPa
    if __package__:from .magus_cpu_output import publish
    else:from magus_cpu_output import publish
    calc=config['MainCalculator'];stage=calc['jobPrefix'];settings=inputs(root,stage);mode=parameters.get('mode','relax');pressure=calc.get('pressure',parameters.get('pressure',0));rows=[]
    with Trajectory(root/'structures.traj') as before,Trajectory(root/'out.traj') as after:
        if not 0<len(before)==len(after)<=1000:raise ValueError('Incomplete TBLite batch')
        for i,(a,b) in enumerate(zip(before,after)):
            if not np.array_equal(a.numbers,b.numbers) or not np.array_equal(a.pbc,b.pbc) or not np.allclose(a.cell,b.cell,rtol=0,atol=1e-9):raise ValueError('TBLite frame order, periodicity or fixed cell changed')
            en,forces,stress=labels(b);fmax=float(np.linalg.norm(forces,axis=1).max());moved=displacement(a,b);enthalpy=(en+pressure*GPa*b.get_volume())/len(b)
            if not np.isclose(b.info['enthalpy'],enthalpy,rtol=0,atol=1e-8):raise ValueError('Wrong TBLite enthalpy at the selected pressure')
            row={'frame':i,'energy_eV':en,'enthalpy_eV_atom':enthalpy,'max_force_eV_A':fmax,'stress_eV_A3':stress.tolist() if stress is not None else None,'max_displacement_A':moved}
            if mode=='scf':
                if moved>1e-9:raise ValueError('Single-point TBLite geometry changed')
            else:
                path=root/'calcFold'/stage/f'frame-{i:04d}.traj';eps=calc.get('eps',.05)
                with Trajectory(path) as hist:
                    if not 1<=len(hist)<=calc.get('maxStep',100)+1 or displacement(a,hist[0])>1e-8 or displacement(b,hist[-1])>1e-8:raise ValueError('Ionic history does not match the input and output geometries')
                    end=hist[-1];initial=hist[0];ef=end.get_potential_energy();ff=end.get_forces()
                    if abs(en-ef)>1e-7 or not np.allclose(forces,ff,rtol=0,atol=1e-7) or stress is not None and not np.allclose(stress,end.get_stress(),rtol=0,atol=1e-7):raise ValueError('TBLite output labels differ from the final optimizer evaluation')
                    row.update(steps=len(hist)-1,force_threshold_eV_A=eps,force_converged=fmax<eps,initial_energy_eV=initial.get_potential_energy(),history_sha256=digest(path))
            rows.append(row)
    report={**settings,'mode':mode,'frames':rows,'pressure_GPa':pressure,'input_sha256':digest(root/'structures.traj'),'trajectory_sha256':digest(root/'out.traj'),'runtime':runtime()}
    publish(root/REPORT,json.dumps(report,sort_keys=True,allow_nan=False).encode());return report


if __name__=='__main__':
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    if sys.argv[1:]==['identity']:print(json.dumps(runtime(),sort_keys=True))
    else:main()
