"""Append frozen ASE labels with the MAGUS connector; never calculate missing properties."""
import hashlib


def labeled_frames(path):
    import numpy as np
    from ase import Atoms
    from ase.io.trajectory import Trajectory
    from ase.stress import full_3x3_to_voigt_6_stress
    with Trajectory(path,'r') as traj:
        for index,a in enumerate(traj):
            # TrajectoryReader restores SinglePointCalculator; do not call a property getter.
            cached={} if a.calc is None or a.calc.check_state(a) else a.calc.results
            b=Atoms(numbers=a.numbers,positions=a.positions,cell=a.cell,pbc=a.pbc)
            for k,shape in [('energy',()),('forces',(len(a),3)),('stress',(6,))]:
                values=[]
                for labels in (a.info,cached):
                    if k not in labels:continue
                    v=np.asarray(labels[k],dtype=float)
                    if k=='stress' and v.shape==(3,3):
                        if not np.allclose(v,v.T,rtol=0,atol=1e-10):raise ValueError(f'Frame {index+1}: asymmetric stress tensor')
                        v=full_3x3_to_voigt_6_stress(v)
                    if v.shape!=shape or not np.isfinite(v).all():raise ValueError(f'Frame {index+1}: invalid {k} label')
                    values.append(v)
                if not values or len(values)==2 and not np.allclose(*values,rtol=1e-10,atol=1e-10):
                    raise ValueError(f'Frame {index+1}: missing or conflicting stored {k}; supply consistent project labels')
                b.info[k]=float(values[0]) if k=='energy' else values[0].copy()
            yield b


def review(root,old_count):
    src=root/'shared-train.cfg'
    with src.open('rb') as f:
        if f.seek(0,2):
            f.seek(-1,2)
            if f.read(1)!=b'\n':raise ValueError('Terminate the original CFG with a newline before native append')
    n=sum(1 for _ in labeled_frames(root/'structures.traj'))
    if not n or old_count+n>50000:raise ValueError('Merged training data must contain at most 50000 frames')
    return n


def verify_labels(cfg,trajectory,symbols):
    """Read back the native format, including its −Vσ convention, against frozen ASE labels."""
    from magus.formatting.mtp import load_cfg
    import numpy as np
    parsed=load_cfg(str(cfg),dict(enumerate(symbols)))
    for i,(a,b) in enumerate(zip(labeled_frames(trajectory),parsed,strict=True)):
        pairs=[(a.positions,b.positions),(a.cell,b.cell)]+[(a.info[k],b.info[k]) for k in ('energy','forces','stress')]
        if not np.array_equal(a.numbers,b.numbers) or not np.array_equal(a.pbc,b.pbc) or not all(np.allclose(x,y,rtol=1e-12,atol=1e-12) for x,y in pairs):
            raise ValueError(f'CFG frame {i+1} differs from its supplied geometry or labels')


def append(root,connector,checked):
    from ase.units import GPa
    from magus_cpu_output import identity
    from magus_mtp_shared import LEVELS,MERGED,DELTA,FIT,check_cfg
    plan=checked['plan'];baseline=root/'shared-train.cfg';locations=[root/'mlFold'/stage/'train.cfg' for stage in LEVELS]
    original=identity(baseline,root)
    if original['sha256']!=checked['inputs']['shared-train.cfg'] or any(identity(p,root)!=original for p in locations):
        raise ValueError('Both native stages must start from the reviewed training data')
    frames=list(labeled_frames(root/'structures.traj'));connector.updatedataset(frames)
    merged=identity(locations[0],root)
    if identity(locations[1],root)!=merged or merged['size']<=original['size']:raise ValueError('Both levels must append identical labeled frames')
    # Verify the original byte prefix, then export only the newly appended suffix and
    # the reusable full data. Save before Accurate rewrites its own file for fitting.
    prefix=hashlib.sha256();remaining=original['size']
    with locations[0].open('rb') as src,(root/MERGED).open('xb') as full,(root/DELTA).open('xb') as delta:
        while remaining:
            block=src.read(min(1<<20,remaining))
            if not block:raise ValueError('Native dataset lost the reviewed prefix')
            prefix.update(block);full.write(block);remaining-=len(block)
        if prefix.hexdigest()!=original['sha256']:raise ValueError('Native dataset changed existing frames')
        while block:=src.read(1<<20):full.write(block);delta.write(block)
    if identity(root/MERGED,root)!=merged:raise ValueError('Merged export differs from native Robust training data')
    count=check_cfg(root/MERGED,len(plan['symbols']),plan['action'] in FIT,plan['pressure_GPa']*GPa,labeled=True)
    if count!=checked['dataset_frames']+len(frames) or len(frames)!=checked['frames'] or check_cfg(root/DELTA,len(plan['symbols']),False,labeled=True)!=len(frames):raise ValueError('Unexpected appended record count')
    verify_labels(root/DELTA,root/'structures.traj',plan['symbols'])
    return {'levels':list(LEVELS),'previous_frames':checked['dataset_frames'],'added_frames':len(frames),'total_frames':count,
            'previous_sha256':original['sha256'],'source_sha256':checked['inputs']['structures.traj'],
            'added_sha256':identity(root/DELTA,root)['sha256'],'merged_sha256':merged['sha256'],'reference_calculations':0}
