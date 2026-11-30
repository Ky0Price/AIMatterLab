"""Data-only compatibility binding for MAGUS OTFDPCalculator.updatedataset and dpdata's NPY writer."""
from collections import Counter, defaultdict, deque
from contextlib import contextmanager
import hashlib
from importlib import metadata
import json
from pathlib import Path
import re
from types import SimpleNamespace

import numpy as np
import magus_dataset_plan as plan
import magus_dataset_labels as labels
from magus_cpu_output import identity,publish


ARRAYS=('box','coord','energy','force','virial')


def runtime(module,dpdata):
    # Include the installed format writer and System/MultiSystems implementation, even when package layouts differ.
    pkg=Path(dpdata.__file__).resolve().parent;hashes={};total=0
    for p in sorted(pkg.rglob('*.py')):
        if p.resolve(strict=True)!=p or not p.is_file():raise ValueError('Linked dpdata implementation file')
        total+=p.stat().st_size
        if total>16<<20 or len(hashes)>=2048:raise ValueError('dpdata implementation exceeds the identity budget')
        hashes[p.relative_to(pkg).as_posix()]=hashlib.sha256(p.read_bytes()).hexdigest()
    return {**{k:metadata.version(k) for k in ('ase','numpy','dpdata')},'plugin_sha256':hashlib.sha256(Path(module.__file__).read_bytes()).hexdigest(),'dpdata_sha256':hashlib.sha256(json.dumps(hashes,sort_keys=True).encode()).hexdigest()}


def inspect(root,previous,cls,module):
    from ase.data import atomic_numbers
    import dpdata
    from magus_cpu_input import mapping
    cfg=plan.dp_controls(mapping(root/'dataset.yaml',None));types=cfg['type_map']
    if any(s not in atomic_numbers or s=='X' for s in types):raise ValueError('Declare chemical elements in DeePMD type-ID order')
    if not (cls is module.OTFDPCalculator and hasattr(module.ASEDPData,'from_traj') and hasattr(dpdata.MultiSystems,'append')):raise ValueError('Missing the native OTF dataset converter or dpdata collection API')
    names=[n for n,_ in plan.ports(previous,plan.DP).values()];inputs={n:identity(root/n,root)['sha256'] for n in names}
    old=labels.trajectory(root,'previous/data.traj') if previous else [];new=labels.trajectory(root,'labels.traj');all_frames=[*old,*new]
    if len(all_frames)>1000:raise ValueError('A cumulative DeePMD export can contain at most 1000 frames')
    by_composition=defaultdict(list)
    for name,frames in [('previous/data.traj',old),('labels.traj',new)]:
        for i,a in enumerate(frames):
            counts=Counter(a.get_chemical_symbols())
            if counts.keys()-set(types):raise ValueError('A trajectory element is absent from type_map')
            by_composition[','.join(str(counts[s]) for s in types)].append([name,i])
    if len(by_composition)>128:raise ValueError('Use at most 128 compositions per export')
    checked={'plugin':plan.DP,'method':cls.__name__+'.updatedataset','previous':previous,'controls':cfg,'inputs':inputs,'runtime':runtime(module,dpdata),'previous_frames':len(old),'new_frames':len(new),'composition_frames':{k:len(v) for k,v in by_composition.items()},'composition_sources_sha256':plan.source_digest(by_composition)}
    return checked,(cls,module,dpdata,old,new)


@contextmanager
def native_data(module,dpdata,types):
    # The pinned release commented out both the LabeledSystem import and MultiSystems base class.
    # Supply those two interfaces only. No model, query calculator, trainer or shell is needed.
    missing=object();before=getattr(module,'LabeledSystem',missing)
    if before is not missing and before is not dpdata.LabeledSystem:raise ValueError('Unexpected dpdata label factory in MAGUS')
    class NativeCollection(module.ASEDPData,dpdata.MultiSystems):
        pass
    def labeled(*,data):
        # Some dpdata releases require ndarray for orig; the native converter supplies a literal zero list.
        if data['orig']!=[0,0,0]:raise ValueError('Unexpected origin in the pinned DeepMD converter')
        return dpdata.LabeledSystem(data={**data,'orig':np.zeros(3)})
    module.LabeledSystem=labeled
    try:yield NativeCollection(type_map=list(types))
    finally:
        if before is missing:del module.LabeledSystem
        else:module.LabeledSystem=before


def array(path,natoms):
    # Only read freshly written numeric arrays. Compare actual 2-D flattened row layouts, not just the file sizes.
    if path.resolve(strict=True)!=path or not path.is_file() or path.stat().st_size>32<<20:raise ValueError('Oversized or linked NPY tensor')
    a=np.load(path,allow_pickle=False,mmap_mode='r');key=path.stem
    width={'coord':natoms*3,'force':natoms*3,'box':9,'virial':9,'energy':1}[key]
    if a.dtype.kind!='f' or a.dtype.itemsize not in (4,8) or not (a.ndim==2 and a.shape[1]==width or key=='energy' and a.ndim==1) or not 1<=len(a)<=1000 or not np.isfinite(a).all():raise ValueError('Unexpected DeePMD array shape, precision or values: '+key)
    return a.reshape(len(a),width)


def verify_array_row(a,types,ids,arrays,row):
    from ase.stress import voigt_6_to_full_3x3_stress
    pos,cell,e,forces,stress=labels.values(a)
    # MAGUS explicitly casts these properties to float32 BEFORE calling dpdata.
    def same(name,wanted):
        if not np.array_equal(arrays[name][row].ravel(),np.asarray(wanted,dtype='float32').ravel()):raise ValueError('DeepMD NPY row differs from its labeled input: '+name)
    same('box',cell);same('energy',e);same('virial',-a.get_volume()*voigt_6_to_full_3x3_stress(stress))
    lookup=defaultdict(deque)
    def key(s,p,f):return (s,*p,*f)
    for i,(s,p,f) in enumerate(zip(a.get_chemical_symbols(),pos.astype('float32'),forces.astype('float32'))):lookup[key(s,p,f)].append(i)
    indices=[]
    for t,p,f in zip(ids,arrays['coord'][row].reshape(-1,3),arrays['force'][row].reshape(-1,3),strict=True):
        bucket=lookup.get(key(types[t],p,f))
        if not bucket:raise ValueError('Exported atom type, coordinates or force do not match the same source atom')
        if len(bucket)!=1:raise ValueError('Identical type, coordinates and force after float32 conversion make source atom indices ambiguous')
        indices.append(bucket.popleft())
    return indices


def readback(root,checked,old,new):
    data=root/'data';types=checked['controls']['type_map'];groups=defaultdict(list)
    for name,frames in [('previous/data.traj',old),('labels.traj',new)]:
        for i,a in enumerate(frames):
            counts=Counter(a.get_chemical_symbols());groups[tuple(counts[s] for s in types)].append((name,i,a))
    members={};systems={};lineage={};used=0
    def member(p):
        nonlocal used
        n=p.relative_to(root).as_posix();meta=identity(p,root);used+=meta['size']
        if used>120<<20:raise ValueError('DeepMD NPY dataset exceeds the archive budget')
        members[n]=meta['sha256']
    if data.resolve(strict=True)!=data or not data.is_dir():raise ValueError('dpdata did not write a new data directory')
    for folder in sorted(data.iterdir()):
        if not folder.is_dir() or folder.resolve(strict=True)!=folder or not re.fullmatch(r'[A-Za-z][A-Za-z0-9_-]{0,239}',folder.name):raise ValueError('Unexpected DeepMD system directory')
        p=folder/'type_map.raw';t=folder/'type.raw';member(p);member(t)
        if max(p.stat().st_size,t.stat().st_size)>8192 or p.read_text().split()!=types:raise ValueError('Exported type_map.raw differs from the declared model type order')
        ids=[int(x) for x in t.read_text().split()]
        if not 1<=len(ids)<=256 or any(x<0 or x>=len(types) for x in ids):raise ValueError('Invalid zero-based atom type ID')
        counts=tuple(ids.count(i) for i in range(len(types)));expected=groups.pop(counts,None)
        if expected is None:raise ValueError('Unexpected or duplicate DeepMD system composition')
        sets=sorted(d for d in folder.iterdir() if d.name.startswith('set.'))
        if not sets or set(folder.iterdir())!={p,t,*sets}:raise ValueError('Unexpected DeepMD system files')
        offset=0;per_set={}
        for si,d in enumerate(sets):
            if d.name!=f'set.{si:03d}' or d.resolve(strict=True)!=d or not d.is_dir() or {n.name for n in d.iterdir()}!={k+'.npy' for k in ARRAYS}:raise ValueError('Expected sequential set.NNN directories containing box, coord, energy, force and virial')
            for k in ARRAYS:member(d/(k+'.npy'))
            arrays={k:array(d/(k+'.npy'),len(ids)) for k in ARRAYS};n=len(arrays['energy'])
            if any(len(x)!=n for x in arrays.values()) or n>len(expected)-offset:raise ValueError('Inconsistent row counts in DeepMD tensors')
            rows=[]
            for j,(source,index,a) in enumerate(expected[offset:offset+n]):rows.append([source,index,verify_array_row(a,types,ids,arrays,j)])
            offset+=n;per_set[d.name]=n;lineage[folder.name+'/'+d.name]=rows
        if offset!=len(expected):raise ValueError('DeepMD export lost labeled frames')
        systems[folder.name]={'atoms':len(ids),'counts':list(counts),'frames':offset,'sets':per_set}
    if groups:raise ValueError('Missing compositions in DeepMD export')
    return systems,lineage,members


def execute(root,checked,loaded):
    from ase.io.trajectory import Trajectory
    from magus_tblite_queue import _write_archive
    cls,module,dpdata,old,new=loaded
    if any((root/n).exists() for n in ('data',plan.DP_TRAJ,plan.DP_ARCHIVE,plan.LINEAGE,plan.REPORT)):raise ValueError('Start a DeepMD export in a fresh project run')
    with native_data(module,dpdata,checked['controls']['type_map']) as systems:
        # Rebuild the prior collection from its stored trajectory as in the native OTF constructor.
        if old:systems.from_traj(old)
        ctx=SimpleNamespace(ml_dir=str(root),trainset=list(old),dpdata=systems);cls.updatedataset(ctx,new)
    with Trajectory(root/plan.DP_TRAJ) as result:
        for a,b in zip(result,[*old,*new],strict=True):labels.compare(a,b)
    summary,rows,members=readback(root,checked,old,new);_write_archive(root,plan.DP_ARCHIVE,members)
    index={'inputs':checked['inputs'],'index_base':0,'files':rows,'members':members}
    index_bytes=json.dumps(index,sort_keys=True,separators=(',',':'),allow_nan=False).encode()
    if len(index_bytes)>2<<20:raise ValueError('DeePMD source-frame index exceeds the 2 MiB collection limit')
    publish(root/plan.LINEAGE,index_bytes)
    if any(identity(root/n,root)['sha256']!=h for n,h in checked['inputs'].items()):raise ValueError('Input trajectory or settings changed during dataset assembly')
    assets={n:identity(root/n,root) for n in (*plan.files(plan.DP),plan.LINEAGE)}
    q={**checked,'systems':summary,'outputs':assets,'counts':{'previous':len(old),'new':len(new),'total':len(old)+len(new),'systems':len(summary)},'model_fits':0,'reference_calculations':0}
    plan.verify_report(q,checked,assets,index);publish(root/plan.REPORT,json.dumps(q,sort_keys=True,allow_nan=False).encode());return q
