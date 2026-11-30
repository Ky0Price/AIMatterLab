"""Fixed-cell PWscf relaxation: bind the final SCF labels to the final ionic geometry."""
import json
from pathlib import Path
import re

import numpy as np
from ase.io import read
from ase.io.trajectory import Trajectory
from ase.units import Bohr, Ry, create_units

if __package__:
    from . import magus_qe as qe
else:
    # -I omits the driver directory; only import helpers next to the approved driver.
    import sys
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import magus_qe as qe

REPORT = 'qe-relax.json'
NUM = r'[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?'


def records(text, source):
    """Read QE's explicit final-coordinate block, independent of ASE's result-image selection."""
    if text.count('JOB DONE.') != 1 or 'convergence NOT achieved' in text:
        raise ValueError('Incomplete PWscf electronic or program termination')
    matched = re.findall(r'bfgs converged in\s+(\d+) scf cycles? and\s+(\d+) bfgs steps?', text, re.I)
    bounds = re.findall(r'criteria:\s*energy <\s*('+NUM+r') Ry, force <\s*('+NUM+r') Ry/Bohr', text)
    cycles = list(map(int, re.findall(r'convergence has been achieved in\s+(\d+) iterations?', text)))
    blocks = re.findall(r'Begin final coordinates(.*?)End final coordinates', text, re.S)
    if (len(matched)!=1 or len(bounds)!=1 or len(blocks)!=1 or 'End of BFGS Geometry Optimization' not in text
            or len(cycles)!=int(matched[0][0]) or not cycles or not all(cycles)):
        raise ValueError('Missing ionic BFGS convergence or inconsistent electronic cycle count')
    # Native dump_espresso emits crystal coordinates. A fixed cell has no CELL_PARAMETERS here.
    lines=blocks[0].strip().splitlines(); rows=[line.split() for line in lines[1:] if line.strip()]
    if not lines or lines[0].strip()!='ATOMIC_POSITIONS (crystal)' or len(rows)!=len(source) or any(len(row)!=4 for row in rows) or [r[0] for r in rows]!=source.get_chemical_symbols():
        raise ValueError('Expected ordered fractional coordinates for all atoms at fixed cell')
    final=source.copy();final.set_scaled_positions([[float(x) for x in row[1:]] for row in rows]);final.calc=None
    starts=[m.start() for m in re.finditer(r'(?m)^[ \t]*![ \t]+total energy[ \t]*=',text)]
    blocks=[text[a:b] for a,b in zip(starts,starts[1:]+[len(text)])]
    if len(blocks)!=len(cycles):raise ValueError('One converged energy per electronic cycle is required')
    from magus.formatting.espresso import _read_total_energy, _read_forces, _read_stress
    timeline=[]
    for block in blocks:
        part=block.splitlines();energy=_read_total_energy(part);force=np.asarray(_read_forces(part));stress=np.asarray(_read_stress(part))
        if (force.shape!=(len(source),3) or stress.shape!=(6,) or not np.isfinite(energy) or not np.isfinite(force).all() or not np.isfinite(stress).all()):
            raise ValueError('Incomplete energy, forces or stress in an ionic evaluation')
        timeline.append((energy,force,stress))
    final.info.update(energy=energy,forces=force,stress=stress)
    etol,ftol=map(float,bounds[0]);efinal=re.findall(r'Final energy\s*=\s*('+NUM+r') Ry',text)
    if len(efinal)!=1 or abs(float(efinal[0])*Ry-energy)>1e-6 or abs(force).max()>ftol*Ry/Bohr+2e-7:
        raise ValueError('Final BFGS energy or maximum force component disagrees with PWscf convergence')
    return final, cycles, int(matched[0][1]), timeline, (etol,ftol)


def main():
    from magus.calculators import espresso
    previous=espresso.load_espresso
    def final_image(filename,input_atoms):
        path=Path(filename).resolve();qe.sha(path,64*1024*1024)
        return records(path.read_text(),input_atoms)[0]
    espresso.load_espresso=final_image
    try:qe.main()
    finally:espresso.load_espresso=previous


def same_geometry(a,b,tol):
    return np.array_equal(a.numbers,b.numbers) and np.allclose(a.cell,b.cell,rtol=0,atol=tol) and np.allclose(a.positions,b.positions,rtol=0,atol=tol)


def observe(directory,cfg):
    bound=qe.inputs(directory,cfg,'relax');stage=bound['stage'];folder=directory/'calcFold'/stage
    prefix=(directory/'inputFold'/stage/'pw.relax').read_bytes();params=qe.template(prefix.decode(),'relax')
    for p in bound['potentials']:
        if qe.sha(folder/p['name'])!=p['sha256']:raise ValueError('PWscf potential differs from the staged UPF')
    units=create_units('2006');energy_scale=Ry/units['Ry'];length_scale=Bohr/units['Bohr'];rows=[]
    with Trajectory(directory/'structures.traj') as before,Trajectory(directory/'out.traj') as after:
        if not 0<len(before)==len(after)<=1000:raise ValueError('Incomplete relaxed trajectory')
        for i,(source,saved) in enumerate(zip(before,after)):
            inp=folder/f'input.{i:03d}';log=folder/f'output.{i:03d}';inp_hash=qe.sha(inp,2*1024*1024);out_hash=qe.sha(log,64*1024*1024)
            if not inp.read_bytes().startswith(prefix):raise ValueError('PW relaxation template changed')
            text=log.read_text();final,cycles,steps,series,(etol,ftol)=records(text,source)
            # ASE uses CODATA 2006 and tensile stress; MAGUS uses its installed ASE units and QE's stress sign.
            images=read(log,format='espresso-out',index=':');version=re.search(r'Program PWSCF v\.(\S+)',text)
            if (not version or len(images)!=len(series) or not same_geometry(images[0],source,7e-5) or not same_geometry(images[-1],final,7e-5) or not same_geometry(saved,final,1e-9)):
                raise ValueError('Initial/final geometry or ionic cycle count differs from PWscf')
            history=[]
            for j,(img,(e,f,s)) in enumerate(zip(images,series)):
                if (not np.array_equal(img.numbers,source.numbers) or not np.allclose(img.cell,source.cell,rtol=0,atol=7e-5)
                    or not np.isclose(img.get_potential_energy()*energy_scale,e,rtol=0,atol=1e-7)
                    or not np.allclose(img.get_forces()*energy_scale/length_scale,f,rtol=0,atol=1e-7)
                    or not np.allclose(-img.get_stress()*energy_scale/length_scale**3,s,rtol=0,atol=1e-7)):
                    raise ValueError('ASE and native PW labels disagree at ionic evaluation '+str(j+1))
                history.append({'scf_iterations':cycles[j],'energy_eV':e,'max_force_eV_A':float(np.linalg.norm(f,axis=1).max())})
            if not all(np.array_equal(final.info[k],saved.info[k]) for k in ('energy','forces','stress')):raise ValueError('Relaxed trajectory does not contain the last evaluated labels')
            # PW prints tolerances to limited precision. Compare to the exact requested thresholds as well.
            if abs(f).max()>params.get('forc_conv_thr',ftol)*Ry/Bohr+2e-7:raise ValueError('Final force exceeds the requested component tolerance')
            delta=final.positions-source.positions;scaled=np.linalg.solve(source.cell.array.T,delta.T).T;displacement=(scaled-np.rint(scaled))@source.cell.array
            rows.append({'frame':i,'input_sha256':inp_hash,'output_sha256':out_hash,'pwscf':version[1],'iterations':cycles[-1],'bfgs_steps':steps,'ionic_evaluations':len(series),'history':history,'force_threshold_Ry_Bohr':ftol,'energy_threshold_Ry':etol,'max_displacement_A':float(np.linalg.norm(displacement,axis=1).max()),'energy_eV':e,'max_force_eV_A':history[-1]['max_force_eV_A'],'stress_QE_eV_A3':s.tolist()})
    report={'mode':'qe-relax',**{k:v for k,v in bound.items() if k not in ('status','calculation')},'frames':rows,'trajectory_sha256':qe.sha(directory/'out.traj'),'input_trajectory_sha256':qe.sha(directory/'structures.traj'),'stress_convention':'QE compression-positive; opposite to ASE tensile stress'}
    payload=json.dumps(report,sort_keys=True,allow_nan=False).encode();path=directory/REPORT
    if not path.exists():
        with path.open('xb') as f:f.write(payload)
    elif qe.sha(path)!=qe.hashlib.sha256(payload).hexdigest():raise ValueError('Relaxation evidence changed')
    return report

if __name__=='__main__':main()
