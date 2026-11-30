"""Fixed-cell ionic reference labels inside a MAGUS NEP training search, not single-point labels."""
from contextlib import contextmanager
from pathlib import Path

import numpy as np
from ase.units import Bohr, GPa, Ry, create_units

if __package__:
    from .magus_qe_relax import records
    from .magus_qe import sha
else:
    from magus_qe_relax import records
    from magus_qe import sha


@contextmanager
def terminal_reader():
    from magus.calculators import espresso
    original=espresso.load_espresso
    def terminal(filename,input_atoms):
        path=Path(filename).resolve();sha(path,64*1024*1024)
        return records(path.read_text(),input_atoms)[0]
    espresso.load_espresso=terminal
    try:yield
    finally:espresso.load_espresso=original


def terminal_reference(source,saved,images,text,pressure,geometry):
    final,cycles,steps,series,(_etol,ftol)=records(text,source)
    if len(images)!=len(cycles) or not geometry(source,images[0],7e-5) or not geometry(images[-1],final,7e-5) or not geometry(saved,final,1e-8):
        raise ValueError('The reference label must use the terminal ionic geometry, not the ML input')
    units=create_units('2006');e=Ry/units['Ry'];l=Bohr/units['Bohr']
    for a,(energy,force,stress) in zip(images,series):
        if (not np.array_equal(a.numbers,source.numbers) or not np.allclose(a.cell,source.cell,rtol=0,atol=7e-5) or
                not np.isclose(a.get_potential_energy()*e,energy,atol=1e-7,rtol=0) or
                not np.allclose(a.get_forces()*e/l,force,atol=1e-7,rtol=0) or
                not np.allclose(-a.get_stress()*e/l**3,stress,atol=1e-7,rtol=0)):
            raise ValueError('Independent PW reader disagrees with the ionic trajectory')
    if any(not np.array_equal(saved.info[k],final.info[k]) for k in ('energy','forces','stress')):
        raise ValueError('Reference energy, forces and stress must come from the same final ionic step')
    enthalpy=(final.info['energy']+pressure*GPa*final.get_volume())/len(final)
    if not np.isclose(enthalpy,saved.info['enthalpy'],atol=5.0001e-7,rtol=0):raise ValueError('Training search used inconsistent terminal enthalpy')
    delta=final.get_scaled_positions()-source.get_scaled_positions();moved=(delta-np.rint(delta))@source.cell.array
    return {'bfgs_steps':steps,'ionic_evaluations':len(cycles),'final_iterations':cycles[-1],
            'max_displacement_A':float(np.linalg.norm(moved,axis=1).max()),'initial_energy_eV':series[0][0],
            'max_final_force_component_eV_A':float(abs(series[-1][1]).max()),'force_threshold_Ry_Bohr':ftol}
