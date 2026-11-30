"""Native generation-scoped seed inputs. Only the reviewed Seeds/ files may participate."""
from collections import Counter
from contextlib import contextmanager
import hashlib
import math
import re

FILE = re.compile(r'Seeds/(?:(?:seeds_([1-9][0-9]?|100)\.traj)|(?:POSCARS_([1-9][0-9]?|100)))')
PORT = re.compile(r'seed-(traj|xdatcar)-([1-9][0-9]?|100)')
LIMIT = 32 << 20


def key(name):
    m=FILE.fullmatch(name)
    if not m:raise ValueError('Use Seeds/seeds_N.traj or Seeds/POSCARS_N with a generation from 1 to 100')
    return int(m[1] or m[2]), 'traj' if m[1] else 'xdatcar'


def name_for(port):
    m=PORT.fullmatch(port)
    if not m:raise ValueError('Invalid seed input port')
    return 'Seeds/'+('seeds_'+m[2]+'.traj' if m[1]=='traj' else 'POSCARS_'+m[2])


def ports(names):
    # read_seeds reads XDATCAR before ASE at each generation, independent of manifest order.
    order=sorted(names,key=lambda n:(key(n)[0],key(n)[1]=='traj'))
    return {f'seed-{fmt}-{n}':(s,'ase-traj' if fmt=='traj' else 'vasp-xdatcar') for s in order for n,fmt in [key(s)]}


def directory(root,expected):
    folder=root/'Seeds'; expected=set(expected)
    if folder.is_symlink() or folder.exists() and (folder.resolve()!=folder or not folder.is_dir()):raise ValueError('Invalid native seed directory')
    found={p.relative_to(root).as_posix() for p in folder.iterdir()} if folder.exists() else set()
    if found!=expected:raise ValueError('The native seed directory differs from the frozen project inputs')
    for s in found:
        path=root/s
        if path.resolve(strict=True)!=path or not path.is_file():raise ValueError('Seed is not a frozen regular file')


def xdatcar(path,allowed):
    """Bound the native text reader's atom/frame counts before it allocates. One fixed lattice per file."""
    if 'traj' in str(path):raise ValueError('This MAGUS version dispatches paths containing traj to ASE trajectory; use a run path without traj for XDATCAR')
    def line(f):
        s=f.readline(65537)
        if len(s)>65536:raise ValueError('XDATCAR line exceeds the seed inspection budget')
        return s
    def nums(s,n):
        fields=s.split()
        if len(fields)!=n or not all(math.isfinite(float(v)) for v in fields):raise ValueError('Invalid XDATCAR coordinate or lattice')
    with path.open(encoding='utf-8') as f:
        line(f);nums(line(f),1)
        for _ in range(3):nums(line(f),3)
        symbols=line(f).split();counts=line(f).split()
        if not symbols or len(symbols)!=len(counts) or set(symbols)-allowed or not all(re.fullmatch('[0-9]{1,3}',v) for v in counts):raise ValueError('Use explicit element names and counts in the XDATCAR header')
        atoms=sum(map(int,counts));frames=0
        if not 1<=atoms<=256:raise ValueError('Use 1–256 atoms per seed')
        while header:=line(f):
            if not header.strip():
                if any(l.strip() for l in iter(lambda:line(f),'')):raise ValueError('Blank lines are only supported at the end of XDATCAR')
                break
            if not re.fullmatch(r'Direct configuration=\s*\d+\s*',header.strip()):raise ValueError('Use a single XDATCAR header followed by Direct configuration= sections')
            frames+=1
            if frames>1000:raise ValueError('Too many seed frames')
            for _ in range(atoms):nums(line(f),3)
        if not frames:raise ValueError('Empty XDATCAR')
    return frames


def geometry(frames):
    import numpy as np
    h=hashlib.sha256()
    for a in frames:
        h.update(len(a).to_bytes(4,'little'))
        for v,t in ((a.numbers,'<i4'),(a.positions,'<f8'),(a.cell,'<f8'),(a.pbc,'u1')):h.update(np.asarray(v,dtype=t).tobytes())
    return h.hexdigest()


def review(root,names,cfg,hashes,allowed_counts=None):
    import numpy as np
    from ase.io import read
    from ase.io.trajectory import Trajectory
    from contextlib import nullcontext
    directory(root,names);reports=[];total=0;by_gen=Counter();symbols=cfg['symbols'];allowed=set(symbols)
    for name,_ in ports(names).values():
        n,fmt=key(name);p=root/name;total+=p.stat().st_size
        if n>cfg['numGen'] or total>LIMIT:raise ValueError('Seed generations must fit numGen and the seed files together must fit 32 MiB')
        if fmt=='traj':source=Trajectory(p,'r')
        else:
            expected=xdatcar(p,allowed);data=read(p,index=':',format='vasp-xdatcar')
            if len(data)!=expected:raise ValueError('XDATCAR frame count differs from its sections')
            source=nullcontext(data)
        with source as frames:
            count=len(frames);by_gen[n]+=count
            base=cfg.get('initSize',cfg['popSize']) if n==1 else cfg['popSize']
            if n>1 and cfg.get('formulaType')=='var':base+=(2**len(cfg['formula'])-2)*cfg.get('ele_size',0)
            if not count or by_gen[n]+base>1000:raise ValueError('Seed inputs exceed the per-generation frame budget')
            for a in frames:
                chem=Counter(a.get_chemical_symbols());counts=tuple(chem[s] for s in symbols)
                if not 1<=len(a)<=256 or set(chem)-allowed or not a.pbc.all() or a.cell.rank!=3 or not np.isfinite(a.positions).all() or not np.isfinite(a.cell).all() or not a.get_volume()>0 or a.constraints:raise ValueError('Bind finite, fully periodic, unconstrained seed crystals of the declared elements')
                # ASE single-point labels on the attached calculator are cleared before the stage runs.
                # MAGUS reads these info keys before relaxation, and reuses pre-existing identities.
                if set(a.info)&{'identity','parents','parentE','pardom','energy','enthalpy','forces','stress','host_guest','host_guest_operation','fingerprint','spg','priNum','priVol','dominators','trajs','compare_info'}:raise ValueError('Export seed geometry without inherited MAGUS labels or lineage metadata')
                if not cfg.get('min_n_atoms',1)<=len(a)<=cfg.get('max_n_atoms',256):raise ValueError('Seed atom count outside the selected search interval')
                if allowed_counts is not None:
                    if counts not in allowed_counts:raise ValueError('Seed composition is outside the explicit project pool')
                else:
                    formula=cfg['formula'];mult=counts[0]//formula[0]
                    if not mult or counts!=tuple(v*mult for v in formula):raise ValueError('Seed composition differs from the selected fixed formula')
            reports.append({'file':name,'generation':n,'format':fmt,'frames':count,'sha256':hashes[name],'geometry_sha256':geometry(frames)})
    return reports


@contextmanager
def capture(root,reviewed,check_seed):
    from magus.search.search import Magus
    expected={r['file']:r for r in reviewed};events={};original=Magus.read_seeds
    def read(search,*args,**kwargs):
        n=int(search.curgen);directory(root,expected)
        if str(root/'Seeds')!=search.seed_dir or search.Population.Ind.check_seed!=check_seed:raise ValueError('The native seed directory or seed check differs from the draft')
        pop=original(search,*args,**kwargs);frames=list(pop);offset=0
        for r in reviewed:
            if r['generation']!=n:continue
            part=frames[offset:offset+r['frames']]
            if len(part)!=r['frames'] or geometry(part)!=r['geometry_sha256']:raise ValueError('Native seed population differs from frozen input: '+r['file'])
            for i,a in enumerate(part):
                ident=a.info.get('identity');expected_id=f'seed{n}-{offset+i}'
                if ident!=expected_id or ident in events or a.info.get('origin')!='seed':raise ValueError('Ambiguous native seed identity')
                events[ident]={'file':r['file'],'frame':i,'generation':n}
            offset+=len(part)
        if len(frames)!=offset:raise ValueError('Unreviewed seed entered the native search')
        return pop
    Magus.read_seeds=read
    try:yield events
    finally:Magus.read_seeds=original
