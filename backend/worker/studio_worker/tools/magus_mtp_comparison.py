"""Compare native single points at the same frozen geometry; never treat either level as reference labels."""
from contextlib import ExitStack


def summarize(root, levels, source_sha, assets, pressure):
    import numpy as np
    from ase.io.trajectory import Trajectory
    from ase.units import GPa
    from magus_cpu_output import identity
    paths={level:('out.traj' if level==levels[-1] else 'robust-predictions.traj') for level in levels}
    # The caller already bounded and hashed the trajectories; verify the same bytes after reading.
    rows=[];diff=[]
    with ExitStack() as stack:
        src=stack.enter_context(Trajectory(root/'structures.traj','r'))
        results=[stack.enter_context(Trajectory(root/paths[k],'r')) for k in levels]
        for i,(a,*frames) in enumerate(zip(src,*results,strict=True)):
            values=[]
            for b in frames:
                if not np.array_equal(a.numbers,b.numbers) or not np.array_equal(a.pbc,b.pbc) or not np.allclose(a.cell,b.cell,atol=1e-6,rtol=1e-8) or not np.allclose(a.positions,b.positions,atol=1e-6,rtol=1e-8):raise ValueError('MTP prediction changed frame order, atom order or single-point geometry')
                if len(levels)==2 and b.info.get('identification')!=i:raise ValueError('MLIP did not preserve the paired frame identifier')
                e=float(b.info['energy']);f=np.asarray(b.info['forces']);s=np.asarray(b.info['stress']);h=float(b.info['enthalpy'])
                if not np.isfinite(e) or f.shape!=(len(a),3) or s.shape!=(6,) or not all(np.isfinite(x).all() for x in (f,s)) or not np.isclose(h,(e+pressure*GPa*b.get_volume())/len(b),rtol=0,atol=5.1e-7):raise ValueError('Incomplete native MTP E/F/stress labels or pressure enthalpy')
                values.append((e,f,s))
            e,f,_=values[-1];formula=a.get_chemical_formula()
            rows.append({'frame':i,'formula':formula,'energy_eV':e,'max_force_eV_A':float(np.linalg.norm(f,axis=1).max())})
            if len(values)==2:
                (er,fr,sr),(ea,fa,sa)=values
                diff.append({'frame':i,'formula':formula,'atoms':len(a),'delta_energy_eV_atom':(ea-er)/len(a),
                             'max_delta_force_eV_A':float(np.linalg.norm(fa-fr,axis=1).max()),'max_delta_stress_eV_A3':float(np.abs(sa-sr).max())})
    if any(identity(root/name,root)!=assets[name] for name in paths.values()):raise ValueError('MTP trajectory changed while computing differences')
    comparison={'direction':'Accurate-Robust','frames':diff,'source_sha256':source_sha,'robust_sha256':assets[paths['Robust']]['sha256'],'accurate_sha256':assets[paths['Accurate']]['sha256']} if diff else None
    return rows,comparison
