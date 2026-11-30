"""Observe the native KIM/BFGS stopping criterion and read back a variable-cell trajectory."""
import numpy as np
from ase.units import GPa


def settings(calc):
    eps=calc.get('eps',.05);limit=calc.get('maxStep',100);move=calc.get('maxMove',.1)
    if (type(limit) is not int or limit<0 or any(type(x) not in (int,float) or not np.isfinite(x) or x<=0 for x in (eps,move))):
        raise ValueError('Use finite positive eps/maxMove and nonnegative integer maxStep for KIM relaxation')
    return eps,limit


def instrument(optimizer,records):
    class ObservedKIMOptimizer(optimizer):
        def run(self,*args,**kw):
            converged=super().run(*args,**kw)
            from ase.filters import FrechetCellFilter
            if not isinstance(self.atoms,FrechetCellFilter):raise ValueError('Expected ASE FrechetCellFilter for KIM variable-cell relaxation')
            fmax=float(self.optimizable.gradient_norm(self.optimizable.get_gradient()))
            if not np.isfinite(fmax) or bool(converged)!=(fmax<self.fmax):raise ValueError('Inconsistent native variable-cell stopping criterion')
            records.append({'steps':int(self.nsteps),'converged':bool(converged),'optimizer_fmax':fmax,'eps':float(self.fmax),'filter':'FrechetCellFilter','scalar_pressure_eV_A3':float(self.atoms.scalar_pressure)})
            return converged
    return ObservedKIMOptimizer


def optimizer_norm(initial,end,pressure):
    from ase.filters import FrechetCellFilter
    from ase.calculators.singlepoint import SinglePointCalculator
    atoms=initial.copy();filt=FrechetCellFilter(atoms,scalar_pressure=pressure*GPa)
    atoms.set_cell(end.cell,scale_atoms=False);atoms.set_positions(end.positions)
    atoms.calc=SinglePointCalculator(atoms,forces=end.get_forces(),stress=end.get_stress())
    return float(np.linalg.norm(filt.get_forces(),axis=1).max())


def checked_history(traj,record,start,end,p,eps,limit):
    steps=len(traj)-1
    if (record.get('filter')!='FrechetCellFilter' or record.get('eps')!=eps or record.get('steps')!=steps or not 0<=steps<=limit
            or not np.isclose(record['scalar_pressure_eV_A3'],p*GPa,rtol=0,atol=1e-12)):
        raise ValueError('KIM cell filter, pressure, threshold or step count differs from the reviewed inputs')
    if not (np.array_equal(traj[0].positions,start.positions) and np.array_equal(traj[0].cell.array,start.cell.array)):
        raise ValueError('KIM optimization did not start from the reviewed cell and positions')
    for a in traj:
        if not (np.array_equal(a.numbers,start.numbers) and a.pbc.all() and np.isfinite(a.positions).all() and np.isfinite(a.cell).all() and np.linalg.det(a.cell.array)*np.sign(np.linalg.det(start.cell.array))>0):
            raise ValueError('Invalid cell orientation, positions or composition in KIM optimization history')
    last=traj[-1];d=last.get_scaled_positions(wrap=False)-end.get_scaled_positions(wrap=False)
    if (not np.allclose(last.cell,end.cell,atol=1e-10,rtol=0) or not np.allclose((d-np.rint(d))@end.cell.array,0,atol=1e-8,rtol=0)
            or not np.isclose(last.get_potential_energy(),end.info['energy'],atol=1e-8,rtol=0)
            or not np.allclose(last.get_forces(),end.info['forces'],atol=1e-8,rtol=0) or not np.allclose(last.get_stress(),end.info['stress'],atol=1e-9,rtol=0)):
        raise ValueError('KIM returned geometry or labels differ from the optimizer endpoint')
    g=optimizer_norm(start,last,p);converged=g<eps
    if not np.isclose(g,record['optimizer_fmax'],rtol=1e-7,atol=1e-9) or converged!=record['converged'] or not converged and steps!=limit:
        raise ValueError('KIM generalized force or convergence differs from the native optimizer')
    residual=last.get_stress().copy()/GPa;residual[:3]+=p
    return {'steps':steps,'max_steps':limit,'force_threshold_eV_A':eps,'converged':converged,'optimizer_fmax':g,'filter':record['filter'],
            'initial_volume_A3':start.get_volume(),'final_volume_A3':end.get_volume(),'max_stress_residual_GPa':float(np.max(np.abs(residual)))}
