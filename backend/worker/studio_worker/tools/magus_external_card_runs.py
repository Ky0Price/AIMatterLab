"""File and process bindings for native file-driven MAGUS calculators. Scientific evaluation stays in the pinned plugin."""
from contextlib import contextmanager
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
from types import SimpleNamespace
from zipfile import ZIP_DEFLATED, ZipFile

if __package__:
    from . import magus_external_cards as cards
else:
    import magus_external_cards as cards


class Records:
    def __init__(self,root,bundle):
        self.root,self.bundle=root,bundle;self.frames=[];self.total=0

    def save(self,index,folder,names):
        if index!=len(self.frames):raise ValueError('Unexpected native frame sequence')
        self.frames.append(self.files(f'frame-{index:04d}',folder,names))

    def files(self,prefix,folder,names):
        row={}
        for name in names:
            p=folder/name
            if p.resolve(strict=True)!=p or not p.is_relative_to(self.root) or not p.is_file():raise ValueError('Missing native frame file: '+name)
            size=p.stat().st_size
            if size==0 or size>32<<20 or self.total+size>120<<20:raise ValueError('Native frame files exceed the transfer budget')
            key=f'{prefix}/{name}';h=hashlib.sha256();written=0
            with p.open('rb') as src,self.bundle.open(key,'w') as dst:
                for block in iter(lambda:src.read(1<<20),b''):
                    h.update(block);dst.write(block);written+=len(block)
                    if written>size:raise ValueError('Native result changed during collection')
            if written!=size:raise ValueError('Incomplete native result file')
            self.total+=size;row[name]={'entry':key,'sha256':h.hexdigest(),'size':size}
        return row


def _run(program,folder,stdin,stdout):
    # The program identity was verified by the external driver. No command from input data or PATH.
    with (folder/stdin).open('rb') as src,(folder/stdout).open('xb') as dst:
        subprocess.run([program],cwd=folder,stdin=src,stdout=dst,check=True)


def same_periodic(a,b,*,fixed_cell=True,frac_atol=5e-6):
    import numpy as np
    # Derivative rows stay meaningful only with an unchanged atom order. Compare lattice metrics for SCF.
    s=a.get_scaled_positions(wrap=False)-b.get_scaled_positions(wrap=False)
    return np.array_equal(a.numbers,b.numbers) and np.all(np.abs(s-np.rint(s))<=frac_atol) and (not fixed_cell or np.allclose(a.cell@a.cell.T,b.cell@b.cell.T,rtol=1e-5,atol=1e-5))


@contextmanager
def siesta(root,plan,program,records):
    import magus.calculators.siesta as module
    from ase.calculators.siesta.parameters import Species
    from ase.io import read
    import numpy as np
    stage=root/'inputFold'/plan['stage'];work=root/'calcFold'/plan['stage'];base=module.Relaxsiesta;original=module.calc_siesta
    class BoundSiesta(base):
        def __init__(self,**kw):
            if kw.get('label')!='struct':raise ValueError('Unexpected SIESTA file label')
            super().__init__(command=program,pseudo_path=str(stage),symlink_pseudos=False,
                             species=tuple(Species(symbol=s,pseudopotential=s+'.psf') for s in plan['symbols']),**kw)
        def set(self,**kw):
            if 'nsw' in kw:
                if kw!={'nsw':0} or plan['mode']!='scf':raise ValueError('Unexpected native SIESTA single-point control')
                # MAGUS calls set(nsw=0), a VASP spelling not accepted by ASE Siesta.
                self._zero_steps=True;return
            return super().set(**kw)
        def write_input(self,*args,**kwargs):
            if self.append_fdf!='preset.fdf' or not Path.cwd().parent==work:raise ValueError('Unexpected SIESTA input folder or preset')
            text=cards.card(stage/'preset.fdf');controls=cards.fdf(text,plan['mode'])
            if controls!=plan['fdf']:raise ValueError('Reviewed SIESTA controls changed')
            # Use the same ASE writer and append order as native Relaxsiesta, without mv/cat/rm in a shell.
            self.append_fdf=None
            try:super().write_input(*args,**kwargs)
            finally:self.append_fdf='preset.fdf'
            p=Path.cwd()/'struct.fdf'
            keys=set(k.lower() for k in controls)
            for line in p.read_text().splitlines():
                words=line.partition('#')[0].split()
                if words and words[0].lower() in keys:raise ValueError('ASE already emitted this FDF key; appended values would be ignored: '+words[0])
            with p.open('a') as f:
                f.write('\n'+text+'\n')
                if getattr(self,'_zero_steps',False) and 'MD.NumCGsteps' not in controls:f.write('MD.NumCGsteps 0\n')
        def execute(self):
            folder=Path.cwd()
            # Confirm the ASE species files it actually wrote, not just a configured pseudo search path.
            from hashlib import sha256
            for number,species in enumerate(self.species(self.atoms)[0],1):
                sym=species['symbol'];used=folder/f'{sym}.{number}.psf';frozen=stage/(sym+'.psf')
                if used.resolve()!=used or not used.is_file() or used.stat().st_size!=frozen.stat().st_size or sha256(used.read_bytes()).digest()!=sha256(frozen.read_bytes()).digest():raise ValueError('ASE pseudopotential differs from the frozen species map: '+sym)
            if folder.parent!=work or self.prefix!='struct':raise ValueError('Unexpected SIESTA output directory')
            _run(program,folder,'struct.fdf','struct.out')
    def batch(calc,frames,**kw):
        if Path.cwd()!=work or kw:raise ValueError('Unexpected native SIESTA invocation')
        out=[]
        for i,a in enumerate(frames):
            d=work/f'frame-{i:04d}';d.mkdir();os.chdir(d)
            try:
                result=original(calc,[a],**kw)
                xv=read('struct.XV',format='siesta-xv')
                if len(result)!=1 or not np.array_equal(xv.numbers,result[0].numbers) or not np.allclose(xv.cell,result[0].cell,rtol=0,atol=1e-9) or not np.allclose(xv.positions,result[0].positions,rtol=0,atol=1e-9):raise ValueError('Returned SIESTA geometry differs from the native XV file')
                records.save(i,d,['struct.fdf','struct.out','struct.XV','FORCE_STRESS']);out.extend(result)
            finally:os.chdir(work)
        return out
    module.Relaxsiesta=BoundSiesta;module.calc_siesta=batch
    try:yield
    finally:module.Relaxsiesta=base;module.calc_siesta=original


def raw_gulp_geometry(path):
    """Read raw core positions before MAGUS standardizes the cell; never attach raw forces to different sites."""
    from ase import Atoms
    if path.stat().st_size>32<<20:raise ValueError('Native GULP output exceeds the preview budget')
    text=path.read_text(encoding='ascii',errors='replace').splitlines();symbols=pos=cell=None;scaled=False
    for i,line in enumerate(text):
        if 'coordinates of atoms' in line or 'Final asymmetric unit coordinates' in line:
            symbols=[];pos=[];scaled=('fractional' in line or 'Frac' in text[i+4]);j=i+6
            while j<len(text) and '------' not in text[j]:
                words=text[j].split();j+=1
                if len(words)<6 or words[2].lower()!='c':raise ValueError('Expected ordered core positions in the native GULP output')
                symbols.append(words[1]);pos.append([float(v) for v in words[3:6]])
        if 'Cartesian lattice vectors' in line:cell=[[float(v) for v in row.split()] for row in text[i+2:i+5]]
    if not symbols or not cell:raise ValueError('Missing raw GULP positions or cell')
    return Atoms(symbols=symbols,cell=cell,pbc=True,**{('scaled_positions' if scaled else 'positions'):pos})


@contextmanager
def gulp(root,plan,program,records):
    import magus.calculators.gulp as module
    import numpy as np
    original,module_process,files=module.load_gulp,module.subprocess,module.shutil
    work=root/'calcFold'/plan['stage'];stage=root/'inputFold'/plan['stage']
    def copy_option(source,target):
        # Native reopens goption for writing. Do not propagate the 0444 input snapshot permissions.
        if Path.cwd()!=work or source not in ('goption.scf','goption.relax') or target!='goption':raise ValueError('Unexpected native GULP option copy')
        return shutil.copyfile(source,target)
    def call(command,*,shell):
        if Path.cwd()!=work or shell is not True:raise ValueError('Unexpected GULP process location')
        if command=='cat goption structure gpot > input':
            # calc_gulp regenerates goption from goption.relax even for scf_serial.
            words=cards.gulp_options(cards.card(work/'goption'),plan['mode'])
            if words!=['nosymmetry' if 'sym' in v else v for v in plan['keywords']]:raise ValueError('Effective GULP keywords changed before launch')
            if cards.card(work/'gpot')!=cards.card(stage/'gpot'):raise ValueError('GULP work copy differs from the project potential')
            with (work/'input').open('wb') as dst:
                for name in ('goption','structure','gpot'):
                    with (work/name).open('rb') as src:shutil.copyfileobj(src,dst)
            return 0
        if command!='gulp < input > output':raise ValueError('Unexpected native GULP command')
        _run(program,work,'input','output');return 0
    def load(name):
        if Path.cwd()!=work or name!='output':raise ValueError('Unexpected GULP result location')
        raw=raw_gulp_geometry(work/name);atoms=original(name)
        if not np.allclose(raw.cell,atoms.cell,rtol=1e-5,atol=1e-5) or not same_periodic(raw,atoms):raise ValueError('GULP geometry was standardized or reordered; its raw force rows cannot be identified with the returned sites')
        records.save(len(records.frames),work,['input','output']);return atoms
    module.subprocess=SimpleNamespace(call=call);module.load_gulp=load;module.shutil=SimpleNamespace(copy=copy_option)
    try:yield
    finally:module.subprocess=module_process;module.load_gulp=original;module.shutil=files


@contextmanager
def binding(root,plan,program,identity=None):
    with ZipFile(root/cards.ARCHIVE,'x',compression=ZIP_DEFLATED,compresslevel=1) as bundle:
        records=Records(root,bundle)
        if plan['backend']=='mtp-noselect':
            if __package__:from .magus_mtp_fixed import binding as attach
            else:from magus_mtp_fixed import binding as attach
        elif plan['backend'] in cards.DEEPMD:
            if __package__:from .magus_deepmd import binding as attach
            else:from magus_deepmd import binding as attach
        elif plan['backend']=='confine':
            if __package__:from .magus_confine import binding as attach
            else:from magus_confine import binding as attach
        elif plan['backend']=='castep':
            if __package__:from .magus_castep import binding as attach
            else:from magus_castep import binding as attach
        else:attach={'siesta':siesta,'gulp':gulp}[plan['backend']]
        args=(identity['deepmd'],) if plan['backend'] in cards.DEEPMD else (identity['confine'],) if plan['backend']=='confine' else ()
        with attach(root,plan,program,records,*args):yield records
