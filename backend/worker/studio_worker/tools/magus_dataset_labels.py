"""Read only stored labels. Preserve energy, Cartesian forces and tensile-positive ASE stress."""
import math
import numpy as np
from ase.io import iread
from ase.io.extxyz import key_val_str_to_dict
from ase.stress import full_3x3_to_voigt_6_stress


def extxyz(path):
    """Bound the extxyz reader and admit just the label fields consumed by both trainers."""
    if path.resolve(strict=True)!=path or not path.is_file() or path.stat().st_size>32<<20:raise ValueError('Use a regular split file up to 32 MiB')
    with path.open(encoding='utf-8') as f:
        def line():
            s=f.readline(16385)
            if len(s)>16384:raise ValueError('Oversized extxyz record')
            return s
        count=0
        while n:=line():
            n=n.strip()
            if not n.isdecimal() or not 1<=int(n)<=256 or count>=2000:raise ValueError('Use at most 2000 frames per split and 256 atoms per frame')
            h=key_val_str_to_dict(line().strip());cols=h.get('Properties','').split(':');groups=[tuple(cols[j:j+3]) for j in range(0,len(cols),3)]
            if len(groups)!=3 or set(groups)!={('species','S','1'),('pos','R','3'),('forces','R','3')} or set(h)!={'Properties','Lattice','pbc','stress','energy'}:raise ValueError('Prior extxyz must store species, positions, forces, cell, PBC, energy and stress, without auxiliary fields')
            stress=np.asarray(h['stress']);cell=np.asarray(h['Lattice']);pbc=np.asarray(h['pbc'])
            if pbc.shape!=(3,) or pbc.dtype.kind!='b' or not pbc.all() or cell.shape!=(3,3) or not np.isfinite(cell).all() or stress.shape!=(3,3) or not np.isfinite(stress).all() or not np.allclose(stress,stress.T,rtol=0,atol=1e-10) or not math.isfinite(float(h['energy'])):raise ValueError('Prior split needs periodic cells and a finite symmetric stress tensor')
            for _ in range(int(n)):
                if len(line().split())!=7:raise ValueError('Truncated extxyz atom record')
            count+=1
    if not count:return []
    with path.open('rb') as f:
        f.seek(-1,2)
        if f.read(1)!=b'\n':raise ValueError('Terminate the final extxyz record before appending another frame')
    out=list(iread(path,index=':',format='extxyz'))
    if len(out)!=count:raise ValueError('ASE frame count differs from extxyz records')
    for a in out:values(a)
    return out


def values(a):
    stored={} if a.calc is None else a.calc.results
    def prop(k):
        if k in a.info:return a.info[k]
        if k in a.arrays:return a.arrays[k]
        return stored[k]
    e=np.asarray(prop('energy'));f=np.asarray(prop('forces'));s=np.asarray(prop('stress'))
    if s.shape==(3,3):s=full_3x3_to_voigt_6_stress(s)
    if not a.pbc.all() or a.cell.rank!=3 or not np.isfinite(a.get_volume()) or not a.get_volume()>0 or e.shape!=() or f.shape!=(len(a),3) or s.shape!=(6,) or not all(np.isfinite(v).all() for v in (a.cell.array,a.positions,e,f,s)):raise ValueError('Expected finite periodic geometry and stored E/F/stress labels')
    return a.positions,a.cell.array,e,f,s


def compare(a,b):
    if not np.array_equal(a.numbers,b.numbers) or not np.array_equal(a.pbc,b.pbc) or not all(np.allclose(x,y,rtol=1e-12,atol=5.1e-8) for x,y in zip(values(a),values(b))):raise ValueError('Native extxyz differs from the source geometry or stored E/F/stress labels')


def trajectory(root,name):
    from ase.io.trajectory import Trajectory
    from magus_cpu_output import inspect_trajectory
    from magus_mtp_dataset import labeled_frames
    path=root/name;inspect_trajectory(path,root)
    with Trajectory(path) as frames:
        if any(a.constraints for a in frames):raise ValueError('Select unconstrained labeled frames; the native writer discards constraints')
    current=list(labeled_frames(path))
    for a in current:values(a)
    return current


def inputs(root,previous):
    from magus_dataset_plan import PARTS
    current=trajectory(root,'labels.traj')
    old={k:extxyz(root/'previous'/('all_'+k+'.xyz')) if previous else [] for k in PARTS}
    return current,old
