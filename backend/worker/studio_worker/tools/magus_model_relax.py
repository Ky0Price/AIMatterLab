"""Evidence for native MAGUS ASE optimizers, shared by fixed neural-potential drivers."""
import numpy as np
from ase.units import GPa


def settings(calc):
    variable=calc.get('relaxLattice',True);eps=calc.get('eps',.05);steps=calc.get('maxStep',100);move=calc.get('maxMove',.1)
    if type(variable) is not bool or type(steps) is not int or steps<0:raise ValueError('Specify boolean relaxLattice and nonnegative integer maxStep')
    if any(type(x) not in (int,float) or not np.isfinite(x) or x<=0 for x in (eps,move)):raise ValueError('eps and maxMove must be finite positive values')
    return variable,eps,steps


def same_geometry(a,b):
    if not (np.array_equal(a.numbers,b.numbers) and np.array_equal(a.pbc,b.pbc) and np.allclose(a.cell,b.cell,rtol=0,atol=1e-9)):return False
    d=a.get_scaled_positions(wrap=False)-b.get_scaled_positions(wrap=False)
    return np.allclose((d-np.rint(d))@a.cell.array,0,rtol=0,atol=1e-8)


def opt_norm(initial,current,variable,p):
    if not variable:return float(np.linalg.norm(current.get_forces(),axis=1).max())
    from ase.filters import FrechetCellFilter
    from ase.calculators.singlepoint import SinglePointCalculator
    a=initial.copy();f=FrechetCellFilter(a,scalar_pressure=p*GPa);a.set_cell(current.cell,scale_atoms=False);a.set_positions(current.positions)
    a.calc=SinglePointCalculator(a,forces=current.get_forces(),stress=current.get_stress())
    return float(np.linalg.norm(f.get_forces(),axis=1).max())


def native_batch(calc,frames,original,config,records,*,extra_labels=(),endpoint=None,before_frame=None):
    """One native history per input; keep the actual optimizer and its termination decision."""
    variable,eps,_=settings(config);base=calc.optimizer
    if records:raise ValueError('Unexpected second native optimization batch')
    class ObservedOptimizer(base):
        def run(self,*args,**kw):
            status=super().run(*args,**kw);g=self.optimizable.get_gradient();norm=float(self.optimizable.gradient_norm(g));kind=type(self.atoms).__name__
            if variable and kind!='FrechetCellFilter':raise ValueError('FrechetCellFilter is required to interpret the recorded variable-cell gradient')
            if not np.isfinite(norm) or self.fmax!=eps or bool(status)!=(norm<eps):raise ValueError('Native optimizer status differs from its gradient criterion')
            records.append({'steps':int(self.nsteps),'filter':kind,'optimizer_fmax':norm,'converged':bool(status)})
            return status
    calc.optimizer=ObservedOptimizer;result=[]
    try:
        for i,atoms in enumerate(frames):
            if before_frame is not None:before_frame(i)
            a=atoms.copy();a.calc=None
            for k in ('energy','forces','stress','enthalpy',*extra_labels):a.info.pop(k,None)
            one=original(calc,[a],logfile=f'frame-{i:04d}.log',trajname=f'frame-{i:04d}.traj')
            if len(one)!=1 or len(records)!=i+1:raise ValueError('Incomplete native optimization for frame '+str(i))
            b=one[0]
            if endpoint is not None:endpoint(calc.relax_calc,b)
            for k in ('energy','enthalpy'):b.info[k]=float(b.info[k])
            result.append(b)
    finally:calc.optimizer=base
    return result


def histories(root,stage,config,p,records,*,extra=None):
    """Check endpoints and reconstruct the final generalized force from stored E/F/stress, without running a model."""
    from ase.io.trajectory import Trajectory
    if __package__:from .magus_cpu_output import identity
    else:from magus_cpu_output import identity
    variable,eps,limit=settings(config);rows=[];files={}
    with Trajectory(root/'structures.traj') as before,Trajectory(root/'out.traj') as after:
        if len(before)!=len(after) or len(before)!=len(records):raise ValueError('Missing native optimization histories')
        for i,(a,b,r) in enumerate(zip(before,after,records)):
            stem=f'calcFold/{stage}/frame-{i:04d}';path=root/(stem+'.traj');files[stem+'.traj']=identity(path,root);files[stem+'.log']=identity(root/(stem+'.log'),root)
            with Trajectory(path) as hist:
                if len(hist)!=1+r['steps'] or not 0<=r['steps']<=limit or not same_geometry(a,hist[0]) or not same_geometry(b,hist[-1]):raise ValueError('Optimization endpoints or step count differ from the native trajectory')
                end=hist[-1];e=end.get_potential_energy();forces=end.get_forces();stress=end.get_stress();v=b.get_volume();h=(e+p*GPa*v)/len(b)
                if forces.shape!=(len(b),3) or np.shape(b.info['forces'])!=forces.shape or stress.shape!=(6,) or np.shape(b.info['stress'])!=stress.shape or not (np.allclose(e,b.info['energy'],rtol=0,atol=1e-6) and np.allclose(forces,b.info['forces'],rtol=0,atol=1e-6) and np.allclose(stress,b.info['stress'],rtol=0,atol=1e-7) and abs(h-b.info['enthalpy'])<1e-5):raise ValueError('Optimizer endpoint labels differ from out.traj')
                g=opt_norm(a,end,variable,p)
                if not np.isclose(g,r['optimizer_fmax'],rtol=1e-6,atol=2e-7) or (g<eps)!=r['converged'] or not r['converged'] and r['steps']!=limit:raise ValueError('Incorrect optimizer force, convergence or step limit')
                for image in hist:
                    if not np.array_equal(image.numbers,a.numbers) or not image.pbc.all() or not np.isfinite(image.cell).all() or not np.isfinite(image.positions).all() or image.get_volume()<=0 or not variable and not np.allclose(image.cell,a.cell,rtol=0,atol=1e-9):raise ValueError('Invalid native optimization path')
                residual=stress.copy()/GPa;residual[:3]+=p
                rows.append({'frame':i,'formula':b.get_chemical_formula(),'energy_eV':float(e),'enthalpy_eV_atom':float(h),'max_force_eV_A':float(np.linalg.norm(forces,axis=1).max()),'stress_eV_A3':stress.tolist(),'max_stress_residual_GPa':float(np.abs(residual).max()),'initial_volume_A3':a.get_volume(),'final_volume_A3':v,'initial_energy_eV':float(hist[0].get_potential_energy()),'force_threshold_eV_A':eps,'max_steps':limit,'history':stem+'.traj','history_sha256':files[stem+'.traj']['sha256'],**r,**(extra(b,end) if extra else {})})
    return {'mode':'relax','variable_cell':variable,'pressure_GPa':p,'frames':rows,'files':files}


def archive_report(root,report,name):
    """Bind the collected ZIP to the scientific report before either is published."""
    if __package__:
        from .magus_tblite_queue import _write_archive
        from .magus_cpu_output import identity
    else:
        from magus_tblite_queue import _write_archive
        from magus_cpu_output import identity
    stage=report['stage'];members={f'calcFold/{stage}/frame-{i:04d}.{ext}' for i in range(len(report['frames'])) for ext in ('traj','log')}
    if members!=set(report['files']):raise ValueError('Incomplete native optimization trajectories or logs')
    path=_write_archive(root,name,{n:report['files'][n]['sha256'] for n in sorted(members)})
    return {'name':name,**identity(path,root)}
