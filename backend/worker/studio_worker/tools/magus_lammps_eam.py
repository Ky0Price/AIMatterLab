"""Project-bound LAMMPS eam/alloy single points. Atom type IDs come from pair_coeff, not Python set order."""
import json
import math
import os
from pathlib import Path
import re
import shlex
import shutil
import sys

if __name__=='__main__':sys.path.insert(0,str(Path(__file__).resolve().parent))
if __package__:from . import magus_lammps as lj
else:import magus_lammps as lj

MODEL='potential.eam.alloy'
REPORT='lammps-results.json'
MAX_BYTES=32*1024*1024


def template(text,symbols):
    rows=[' '.join(s.split()) for s in text.splitlines() if s.strip() and not s.lstrip().startswith('#')]
    if len(rows)!=11 or rows[:5]!=[*lj.LINES[:4],'pair_style eam/alloy'] or rows[6:]!=lj.LINES[8:]:raise ValueError('Use the metal-unit eam/alloy single-point template with one run 0')
    coeff=rows[5].split();types=coeff[4:]
    if (coeff[:4]!=['pair_coeff','*','*',MODEL] or not types or any(not re.fullmatch('[A-Z][a-z]?',s) for s in types) or len(set(types))!=len(types) or not isinstance(symbols,list) or len(symbols)!=len(types) or set(symbols)!=set(types)):raise ValueError('Map each configured element to one LAMMPS atom type in pair_coeff * * potential.eam.alloy')
    return types


def setfl(path,types):
    """Validate DYNAMO setfl arrays (F, density, r*phi), including their declared lengths."""
    from ase.data import atomic_numbers
    if not path.is_file() or path.resolve(strict=True)!=path or not 0<path.stat().st_size<=MAX_BYTES:raise ValueError('Bind a regular setfl eam/alloy potential up to 32 MiB')
    with path.open(encoding='ascii') as f:
        comments=[f.readline().strip() for _ in range(3)];header=f.readline().split();grid=f.readline().split();elements=header[1:]
        if any(u!='metal' for c in comments for u in re.findall(r'\bUNITS:\s*(\S+)',c)):raise ValueError('The setfl units must be metal')
        if not header or not header[0].isdigit() or int(header[0])!=len(elements) or not 1<=len(elements)<=118 or len(set(elements))!=len(elements) or any(e not in atomic_numbers or e=='X' for e in elements) or not set(types)<=set(elements):raise ValueError('The setfl element header does not cover the template atom types')
        if len(grid)!=5:raise ValueError('Invalid setfl grid declaration')
        nrho,drho,nr,dr,cutoff=int(grid[0]),float(grid[1]),int(grid[2]),float(grid[3]),float(grid[4]);m=len(elements)
        if min(nrho,nr)<5 or not all(math.isfinite(x) and x>0 for x in (drho,dr,cutoff)) or m*(nrho+nr)+m*(m+1)//2*nr>MAX_BYTES//2:raise ValueError('Invalid or oversized setfl grid')
        tokens=(v for line in f for v in line.split());masses=[]
        def next_token():
            v=next(tokens,None)
            if v is None:raise ValueError('Truncated setfl potential table')
            return v
        def values(n):
            for _ in range(n):
                if not math.isfinite(float(next_token())):raise ValueError('Nonfinite setfl potential value')
        for e in elements:
            z=int(next_token());mass=float(next_token());lattice=float(next_token());next_token()
            if z!=atomic_numbers[e] or not math.isfinite(mass) or mass<=0 or not math.isfinite(lattice):raise ValueError('Setfl species metadata differs from its element header')
            masses.append(mass);values(nrho+nr)
        values(m*(m+1)//2*nr)
        if next(tokens,None) is not None:raise ValueError('Unexpected extra setfl table values')
    return {'file':MODEL,'sha256':lj.sha(path),'elements':elements,'masses_amu':masses,'nrho':nrho,'drho':drho,'nr':nr,'dr_A':dr,'cutoff_A':cutoff}


def inputs(root,cfg,params):
    import numpy as np
    from ase.io.trajectory import Trajectory
    c=cfg['MainCalculator'];stage=c['jobPrefix'];folder=root/'inputFold'/stage
    if c.get('calculator')!='lammps' or params.get('mode')!='scf' or c.get('mode')!='serial' or c.get('units')!='metal' or set(c)-{'calculator','jobPrefix','mode','units','pressure'}:raise ValueError('Use a serial metal-unit LAMMPS single point and register the executable separately')
    types=template((folder/'in.scf').read_text(),cfg.get('symbols'));model=setfl(folder/MODEL,types);p=c.get('pressure',params.get('pressure',0));exe=lj.program()
    if type(p) not in (int,float) or not math.isfinite(p):raise ValueError('Use finite external pressure in GPa')
    with Trajectory(root/'structures.traj') as frames:
        if not 1<=len(frames)<=1000:raise ValueError('Empty or oversized LAMMPS batch')
        for a in frames:
            cell=a.cell.array
            if not a.pbc.all() or a.constraints or not 1<=len(a)<=256 or set(a.get_chemical_symbols())-set(types) or not np.isfinite(a.positions).all() or not np.isfinite(cell).all() or not np.all(np.diag(cell)>0) or not np.allclose(np.triu(cell,1),0,atol=1e-12,rtol=0):raise ValueError('Use an unconstrained periodic orthorhombic or restricted triclinic structure of mapped elements')
    return {'calculator':'lammps','pair_style':'eam/alloy','stage':stage,'type_elements':types,'potential':model,'cutoff_A':model['cutoff_A'],'pressure_GPa':p,'program':exe,'program_sha256':lj.sha(exe),'template_sha256':lj.sha(folder/'in.scf')}


def main():
    import magus.calculators.lammps as lm
    from magus.entrypoints.main import main as native
    from magus_cpu_input import mapping
    from magus_cpu_output import publish
    root=Path.cwd();cfg=mapping(root/'config.yaml',None);q=inputs(root,cfg,{'mode':'scf'});exe=q['program'];rt=lj.runtime(exe);init=lm.LammpsCalculator.__init__;once=lm.calc_lammps_once;rows=[]
    if rt['libraries_sha256']!=os.environ.get('AIMATTERLAB_LMP_LIBRARIES'):raise ValueError('LAMMPS linked libraries changed after review')
    for k in list(os.environ):
        if k.startswith('LD_') or k in ('LAMMPS_POTENTIALS','LAMMPS_PLUGIN_PATH'):os.environ.pop(k,None)
    def bind(calc,**kwargs):
        init(calc,**kwargs)
        # The pinned plugin derives specorder from a set. Bind type IDs to the actual reviewed pair_coeff tokens.
        calc.lammps_setup.update(symbols=list(q['type_elements']),exe_cmd=shlex.quote(exe)+' -in in.lammps -log log.lammps -screen none')
    def preserve(setup,a):
        parent=Path.cwd();d=parent/f'frame-{len(rows):04d}';d.mkdir()
        if (setup['symbols']!=q['type_elements'] or setup['units']!='metal' or lj.sha(parent/'in.lammps')!=q['template_sha256'] or (not rows and lj.sha(parent/MODEL)!=q['potential']['sha256']) or any((parent/n).exists() for n in ('out.dump','log.lammps','data'))):raise ValueError('LAMMPS frame inputs or work directory differ from the reviewed job')
        out=once(setup,a)
        if out is None:raise ValueError('LAMMPS failed; inspect the native stage log')
        for n in ('out.dump','log.lammps','data'):shutil.move(parent/n,d/n)
        rows.append(d.relative_to(root).as_posix());return out
    lm.LammpsCalculator.__init__=bind;lm.calc_lammps_once=preserve
    try:native()
    finally:lm.LammpsCalculator.__init__=init;lm.calc_lammps_once=once
    if lj.runtime(exe)!=rt:raise ValueError('LAMMPS runtime changed during calculation')
    publish(root/'lammps-runtime.json',json.dumps({**rt,'directories':rows,'type_elements':q['type_elements']},sort_keys=True).encode())


def observe(root,cfg,params):
    import numpy as np
    from ase.io.trajectory import Trajectory
    from ase.io.lammpsrun import read_lammps_dump_text
    from ase.units import GPa
    from magus_cpu_output import identity,publish
    q=inputs(root,cfg,params);stage='calcFold/'+q['stage'];types=q['type_elements'];rt=json.loads((root/'lammps-runtime.json').read_bytes());dirs=rt.pop('directories');actual_types=rt.pop('type_elements');rows=[];files={};versions=set()
    if rt!=lj.runtime(q['program']) or actual_types!=types:raise ValueError('Different EAM runtime or atom type order')
    for n,h in [(MODEL,q['potential']['sha256']),('in.lammps',q['template_sha256'])]:
        key=stage+'/'+n;files[key]=identity(root/key,root)
        if files[key]['sha256']!=h:raise ValueError('Executed EAM model or template differs from snapshot')
    with Trajectory(root/'structures.traj') as before,Trajectory(root/'out.traj') as after:
        if len(before)!=len(after) or len(before)!=len(dirs):raise ValueError('Incomplete EAM batch')
        for i,(a,b) in enumerate(zip(before,after)):
            d=f'{stage}/frame-{i:04d}';folder=root/d
            if dirs[i]!=d:raise ValueError('Wrong native EAM frame directory')
            for n in ('data','log.lammps','out.dump'):files[d+'/'+n]=identity(folder/n,root)
            log=(folder/'log.lammps').read_text();lines=log.splitlines();header='Step Temp Press PotEng TotEng Pxx Pyy Pzz Pyz Pxz Pxy';hits=[j for j,s in enumerate(lines) if ' '.join(s.split())==header];version=re.search(r'^LAMMPS \(([^\n]+)\)',log,re.M)
            coeff='pair_coeff * * '+MODEL+' '+' '.join(types)
            if len(hits)!=1 or not version or 'Total wall time:' not in log or not lines[hits[0]+2].startswith('Loop time of') or coeff not in [' '.join(s.split()) for s in lines]:raise ValueError('Expected one completed EAM single point with the selected model and type map')
            versions.add(version[1]);v=np.fromstring(lines[hits[0]+1],sep=' ');order=np.argsort(a.get_scaled_positions()[:,2]);symbols=a[order].get_chemical_symbols()
            with (folder/'out.dump').open() as f:dump=read_lammps_dump_text(f,specorder=types)
            # Read actual LAMMPS data type IDs independently of the output dump reader.
            data=(folder/'data').read_text().split('Atoms # atomic\n',1)[1];ids={int(row[0]):int(row[1]) for s in data.splitlines() if (row:=s.split())};expected_ids=[types.index(e)+1 for e in symbols]
            if ids!=dict(enumerate(expected_ids,1)) or b.get_chemical_symbols()!=symbols or dump.get_chemical_symbols()!=symbols:raise ValueError('LAMMPS data/dump and input species mapping differ')
            if len(v)!=11 or v[0]!=0 or not np.isfinite(v).all():raise ValueError('Invalid EAM thermo record')
            delta=(b.positions-a.positions[order])@np.linalg.inv(a.cell.array);delta-=np.rint(delta);stress=-v[5:11]*1e-4;h=(v[3]+q['pressure_GPa']*GPa*b.get_volume())/len(b)
            if not b.pbc.all() or not np.allclose(a.cell,b.cell,atol=1e-9,rtol=0) or np.abs(delta@a.cell.array).max()>1e-8 or not np.array_equal(b.positions,dump.positions) or not np.array_equal(b.info['forces'],dump.get_forces()) or b.info['energy']!=v[3] or not np.allclose(b.info['stress'],stress,atol=1e-12,rtol=1e-13) or abs(h-b.info['enthalpy'])>5.1e-7:raise ValueError('EAM native output disagrees with thermo, dump or input geometry')
            rows.append({'frame':i,'formula':b.get_chemical_formula(),'output_to_input':order.tolist(),'type_ids':expected_ids,'energy_eV':v[3],'enthalpy_eV_atom':b.info['enthalpy'],'max_force_eV_A':float(np.linalg.norm(b.info['forces'],axis=1).max()),'tensile_stress_GPa':stress.tolist(),'warnings':[s[:500] for s in lines if s.startswith('WARNING:')][:20],'directory':d})
    if len(versions)!=1:raise ValueError('Different LAMMPS versions in batch')
    result={**q,'mode':'scf','units':'metal','version':versions.pop(),'libraries_sha256':rt['libraries_sha256'],'input_sha256':lj.sha(root/'structures.traj'),'config_sha256':lj.sha(root/'config.yaml'),'output_sha256':lj.sha(root/'out.traj'),'frames':rows,'files':files};publish(root/REPORT,json.dumps(result,allow_nan=False,sort_keys=True).encode());return result

if __name__=='__main__':
    main()
