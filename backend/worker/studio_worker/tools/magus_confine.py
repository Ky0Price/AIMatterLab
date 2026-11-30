"""Bind the pinned confine formatter and OUTCAR reader to a licensed, site-declared VASP build."""
from contextlib import contextmanager
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
from types import FunctionType, SimpleNamespace

HEX=re.compile('[a-f0-9]{64}')
LABEL=re.compile('[A-Z][a-z]?(?:_[A-Za-z0-9_]{1,20})?')
MASK={'confined_1d':'001','confined_2d':'110'}
WALL=('LJ_D','LJ_A','LJ_W')


def bounded(path,limit):
    if not path.is_file() or path.resolve(strict=True)!=path or not 0<path.stat().st_size<=limit:
        raise ValueError('Missing, linked or oversized confined VASP file: '+path.name)
    return path


def installation(program,*,with_paths=False):
    """The site, not a project INCAR, declares the patched binary and licensed PAW hashes."""
    p=Path(program);raw=bounded(p.with_name(p.name+'.confine.json'),128<<10).read_bytes();doc=json.loads(raw)
    if not isinstance(doc,dict) or set(doc)!={'schema','patch','program_sha256','potentials'} or doc['schema']!='aimatterlab-confined-vasp-v1' or not isinstance(doc['patch'],str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.+/-]{0,95}',doc['patch']) or not HEX.fullmatch(str(doc['program_sha256'])):raise ValueError('Expected a site release identifier and executable hash for the confined VASP build')
    pots=doc['potentials']
    if not isinstance(pots,dict) or not 1<=len(pots)<=256:raise ValueError('List licensed element/variant PAW files available to this installation')
    for label,row in pots.items():
        if not LABEL.fullmatch(label) or not isinstance(row,dict) or set(row)!={'path','sha256'} or not isinstance(row['path'],str) or not Path(row['path']).is_absolute() or Path(row['path']).name!='POTCAR' or not HEX.fullmatch(str(row['sha256'])):raise ValueError('Bind a named element/variant to one absolute POTCAR and SHA-256')
    public={'patch':doc['patch'],'manifest_sha256':hashlib.sha256(raw).hexdigest(),'program_sha256':doc['program_sha256'],'potentials':{k:{'sha256':v['sha256']} for k,v in pots.items()}}
    return (public,pots) if with_paths else public


def settings(c,symbols):
    if set(c)-{'calculator','jobPrefix','mode','pressure','structureType','xc','ppLabel',*WALL} or c.get('xc','PBE')!='PBE' or c.get('structureType') not in MASK:raise ValueError('Choose confined_1d or confined_2d with PBE; program and PAW library belong to the registered resource')
    suffix=c.get('ppLabel',['']*len(symbols))
    if not isinstance(suffix,list) or len(suffix)!=len(symbols) or not all(isinstance(s,str) and re.fullmatch('(?:_[A-Za-z0-9_]{1,20})?',s) for s in suffix):raise ValueError('Use one literal PAW suffix per declared element')
    for k in WALL:
        row=c.get(k)
        if not isinstance(row,list) or len(row)!=len(symbols) or not all(type(v) in (float,int) and math.isfinite(v) for v in row):raise ValueError('Supply one finite '+k+' per declared element in symbols order')
    return {'structure_type':c['structureType'],'optcell':MASK[c['structureType']],'paw_labels':dict(zip(symbols,[s+v for s,v in zip(symbols,suffix)])),'wall':{k:dict(zip(symbols,c[k])) for k in WALL}}


def incar(text,mode):
    options={};enums={'GGA':{'PE'},'PREC':{'NORMAL','ACCURATE'},'ALGO':{'NORMAL','FAST'},'LCHARG':{'.FALSE.'},'LWAVE':{'.FALSE.'},'LREAL':{'.FALSE.','AUTO'}}
    integers={'NSW','ISIF','IBRION','ISMEAR','ISPIN','ISTART','ICHARG','ISYM','NELM','IVDW'}
    reals={'ENCUT','EDIFF','EDIFFG','POTIM','SIGMA'}
    for line in text.splitlines():
        line=re.split('[!#]',line,1)[0].strip()
        if not line or line=='INCAR created by Atomic Simulation Environment':continue
        m=re.fullmatch(r'([A-Za-z]+)\s*=\s*([^\s;]+)',line)
        if not m:raise ValueError('Use one literal INCAR setting per line')
        k,v=m[1].upper(),m[2].upper()
        if k in options:raise ValueError('Duplicate INCAR setting: '+k)
        if k in enums and v in enums[k]:options[k]=v
        elif k in integers and re.fullmatch('-?[0-9]{1,6}',v):options[k]=int(v)
        elif k in reals and re.fullmatch(r'[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:E[-+]?\d+)?',v) and math.isfinite(float(v)):options[k]=float(v)
        else:raise ValueError('Unsupported INCAR setting; the native formatter supplies PSTRESS and LJ arrays: '+k)
    if options.get('GGA')!='PE' or options.get('ISPIN',1)!=1 or options.get('ISTART',0)!=0 or options.get('ICHARG',2)!=2 or options.get('ENCUT',0)<=0 or options.get('EDIFF',1.e-4)<=0 or options.get('ISMEAR') not in (-1,0) or options.get('ISIF') not in (2,3):raise ValueError('Use PBE, a positive cutoff, stress, unpolarized occupations and a fresh charge density')
    if mode=='scf' and (options.get('NSW')!=0 or options.get('IBRION',-1)!=-1) or mode=='relax' and (not 1<=options.get('NSW',0)<=10000 or options.get('IBRION') not in (1,2,3)):raise ValueError('Match NSW and IBRION to the selected single point or ionic relaxation')
    return options


def mesh(atoms,geometry):
    lengths=atoms.cell.lengths();grid=[int(1/(n*.03)) if axis=='1' else 1 for n,axis in zip(lengths,MASK[geometry])]
    if min(grid)<1:raise ValueError('The native confinement formatter would emit zero k points along a periodic direction')
    return grid


def occupations(path):
    # The native gap indexes bands by N_e/2, which only has meaning for an integer-filled, spin-degenerate manifold.
    rows=bounded(path,32<<20).read_text().splitlines();ne,nk,nb=map(int,rows[5].split());filled=ne//2
    if not 0<filled<nb or not 0<nk or len(rows)<6+nk*(2+nb):raise ValueError('Incomplete non-spin-polarized EIGENVAL')
    full=ne%2==0;vs=[];cs=[]
    for k in range(nk):
        start=8+k*(2+nb);energies=[]
        for j,line in enumerate(rows[start:start+nb]):
            band,e,f=line.split();e=float(e);f=float(f)
            if int(band)!=j+1 or not math.isfinite(e) or not math.isfinite(f):raise ValueError('Invalid EIGENVAL band row')
            energies.append(e);full=full and abs(f-(2 if j<filled else 0))<=1.e-4
        vs.append(energies[filled-1]);cs.append(energies[filled])
    return {'electrons':ne,'sampled_kpoints':nk,'integer_filling':full,'direct_gap_eV':max(0.,min(c-v for c,v in zip(cs,vs))) if full else None,'indirect_gap_eV':max(0.,min(cs)-max(vs)) if full else None}


def check_frame_identity(plan,site,frame):
    types=frame['poscar_species'];labels=plan['paw_labels']
    if not types or frame['patch']!=site['patch'] or frame['manifest_sha256']!=site['manifest_sha256'] or frame['optcell']!=plan['optcell'] or frame['paw_sha256']!=[site['potentials'][labels[s]]['sha256'] for s in types] or frame['wall']!={k:[plan['wall'][k][s] for s in types] for k in WALL}:raise ValueError('Confinement settings or PAW sequence differ from the bound site and project')


@contextmanager
def binding(root,plan,program,records,site):
    import numpy as np
    import magus.calculators.confine as plugin
    from ase.io import read
    from ase.units import GPa
    from magus_external import digest
    from magus_external_cards import card
    cls=plugin.VaspCalculator;original_serial=(cls.scf_serial,cls.relax_serial);native_dump=plugin.dump_vaspc;original_process=plugin.subprocess
    work=root/'calcFold'/plan['stage'];source=root/'inputFold'/plan['stage']/'INCAR';program_path=Path(program)
    observed,locations=installation(program,with_paths=True)
    if observed!=site or digest(program_path)!=site['program_sha256']:raise ValueError('Confined VASP installation differs from the reviewed site build')
    if set(plan['paw_labels'].values())-site['potentials'].keys():raise ValueError('The site declaration does not provide every requested PAW variant')
    state={}
    def dump(atoms,setup,lines):
        folder=Path.cwd();state.clear();order=[];hashes=[]
        def append(cmd):
            # Native formatter emits one cat command per POSCAR species group. Do the exact ordered copy without a shell.
            m=re.fullmatch(r'cat AIMLPAW/([A-Z][a-z]?(?:_[A-Za-z0-9_]{1,20})?)/POTCAR >>POTCAR',cmd)
            if not m or m[1] not in plan['paw_labels'].values():raise ValueError('Unexpected PAW reference in native formatter')
            label=m[1];row=locations[label];p=bounded(Path(row['path']),64<<20);h=hashlib.sha256()
            with p.open('rb') as src,(folder/'POTCAR').open('ab') as dst:
                header=src.readline(512).decode('ascii').split();src.seek(0)
                if len(header)<2 or header[:2]!=['PAW_PBE',label]:raise ValueError('Licensed PAW header differs from the PBE species variant: '+label)
                for b in iter(lambda:src.read(1<<20),b''):h.update(b);dst.write(b)
            if h.hexdigest()!=row['sha256']:raise ValueError('Licensed PAW file differs from the site declaration: '+label)
            order.append(label);hashes.append(h.hexdigest());return 0
        fmt=FunctionType(native_dump.__code__,{**native_dump.__globals__,'os':SimpleNamespace(path=os.path,system=append,remove=os.remove)},native_dump.__name__,native_dump.__defaults__)
        fmt(atoms,{**setup,'pp_dir':'AIMLPAW/'},lines)
        pos=read(folder/'POSCAR',format='vasp');types=(folder/'POSCAR').read_text().splitlines()[0].split();grid=mesh(atoms,plan['structure_type'])
        if not np.array_equal(pos.numbers,atoms.numbers) or not np.allclose(pos.positions,atoms.positions,rtol=0,atol=1e-8) or not np.allclose(pos.cell,atoms.cell,rtol=0,atol=1e-8) or order!=[plan['paw_labels'][s] for s in types]:raise ValueError('Native POSCAR atom order or PAW sequence differs from input')
        wall={k:[plan['wall'][k][s] for s in types] for k in WALL};effective=card(folder/'INCAR');regular=[];extra={}
        for line in effective.splitlines():
            k=line.partition('=')[0].strip()
            if k in (*WALL,'PSTRESS'):
                if k in extra:raise ValueError('Duplicate generated confinement setting: '+k)
                extra[k]=[float(x) for x in line.partition('=')[2].split()]
            else:regular.append(line)
        if extra!={**wall,'PSTRESS':[10*plan['pressure_GPa']]} or incar('\n'.join(regular),plan['mode'])!=plan['incar'] or (folder/'OPTCELL').read_text().strip()!=plan['optcell']:raise ValueError('Effective INCAR or OPTCELL differs from reviewed confinement settings')
        kpoints=(folder/'KPOINTS').read_text().splitlines()
        if len(kpoints)!=5 or kpoints[1:3]!=['0','Monkhorst-Pack'] or list(map(int,kpoints[3].split()))!=grid+[0,0,0] or kpoints[4].split()!=['0','0','0']:raise ValueError('Unexpected native confinement k mesh')
        state.update(patch=site['patch'],manifest_sha256=site['manifest_sha256'],optcell=plan['optcell'],wall=wall,poscar_species=types,paw_sha256=hashes,kpts=grid)
    def call(cmd,shell):
        folder=Path.cwd()
        if cmd!='AIML_CONFINE' or not shell or folder.parent!=work or not state or digest(program_path)!=site['program_sha256']:raise ValueError('Unexpected confined VASP invocation')
        with (folder/'vasp.stdout').open('xb') as log:subprocess.run([program],cwd=folder,stdin=subprocess.DEVNULL,stdout=log,check=True)
        for n in ('OUTCAR','EIGENVAL'):bounded(folder/n,32<<20)
        state['executed']=True;return 0
    def serial(calc,frames):
        if Path.cwd()!=work or calc.mode!='serial' or calc.vasp_setup['structure_type']!=plan['structure_type'] or calc.vasp_setup['pressure']!=plan['pressure_GPa']:raise ValueError('Native confine stage differs from the project')
        result=[]
        for i,a in enumerate(frames):
            folder=work/f'frame-{i:04d}';folder.mkdir();shutil.copyfile(source,folder/'INCAR');os.chdir(folder)
            try:
                # Both pinned serial methods reference a missing get_calc; its underlying worker accepts the setup dictionary directly.
                batch=plugin.calc_vasp({**calc.vasp_setup,'exe_cmd':'AIML_CONFINE'},[a])
                if not state.get('executed') or len(batch)!=1:raise ValueError('No native confined VASP frame; inspect the per-frame log')
                b,=batch;last=read('OUTCAR',format='vasp-out');obs=occupations(folder/'EIGENVAL');steps=b.info['relax_step'];stress=np.asarray(b.info['stress']);h=(b.info['energy']+plan['pressure_GPa']*GPa*b.get_volume())/len(b)
                fixed=[axis for axis,v in enumerate(plan['optcell']) if v=='0' or plan['incar']['ISIF']==2 or plan['mode']=='scf']
                if (not np.array_equal(last.numbers,a.numbers) or not np.array_equal(last.numbers,b.numbers) or not np.allclose(last.cell,b.cell) or not np.allclose(last.positions,b.positions) or not np.allclose(a.cell[fixed],b.cell[fixed],rtol=1e-5,atol=1e-5) or not np.isclose(last.get_potential_energy(),b.info['energy']) or not np.allclose(last.get_forces(),b.info['forces']) or stress.shape!=(6,) or not np.allclose(last.get_stress(),stress) or abs(h-b.info['enthalpy'])>5.1e-7 or len(steps)!=1 or steps[0]<1 or (plan['mode']=='scf' and steps!=[1])):raise ValueError('Native result differs from OUTCAR, OPTCELL, or the selected operation')
                for key in ('direct_gap','indirect_gap'):
                    if obs['integer_filling']:
                        if not math.isclose(b.info[key],obs[key+'_eV'],abs_tol=1e-8):raise ValueError('Native gap differs from the EIGENVAL band edges')
                    else:b.info.pop(key,None)
                detail={k:v for k,v in state.items() if k!='executed'};detail.update(obs,ionic_steps=steps[0],native_enthalpy_eV_atom=b.info['enthalpy'],stress_eV_A3=stress.tolist());check_frame_identity(plan,site,detail)
                members=records.files(f'frame-{i:04d}',folder,('INCAR','POSCAR','KPOINTS','OPTCELL','OUTCAR','EIGENVAL'));records.frames.append({'native_files':members,'confine':detail});result.append(b)
            finally:
                # The assembled licensed bytes are not a result asset, even on a failed calculation.
                paw=folder/'POTCAR'
                if paw.parent.resolve(strict=True)==folder and folder.parent==work:paw.unlink(missing_ok=True)
                os.chdir(work)
        return result
    cls.scf_serial=cls.relax_serial=serial;plugin.dump_vaspc=dump;plugin.subprocess=SimpleNamespace(call=call)
    try:yield
    finally:cls.scf_serial,cls.relax_serial=original_serial;plugin.dump_vaspc=native_dump;plugin.subprocess=original_process
