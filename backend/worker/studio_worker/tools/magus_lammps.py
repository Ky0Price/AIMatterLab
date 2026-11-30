"""Single-element, periodic metal-unit lj/cut batches through the fixed MAGUS LammpsCalculator."""
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import sys

REPORT='lammps-results.json'
NUM=r'(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?'
# Each allowed command is consumed whole. No LAMMPS variables, file indirection, executable commands or extra runs.
LINES=['units metal','atom_style atomic','boundary p p p','read_data data',f'mass 1 ({NUM})',f'pair_style lj/cut ({NUM})',f'pair_coeff 1 1 ({NUM}) ({NUM})','pair_modify shift (yes|no)','thermo_style custom step temp press pe etotal pxx pyy pzz pyz pxz pxy','thermo_modify norm no format float %.17g','dump d all custom 1 out.dump id type x y z fx fy fz','dump_modify d sort id format float %.17g','run 0']

def template(text):
    rows=[' '.join(s.split()) for s in text.splitlines() if s.strip() and not s.lstrip().startswith('#')];values=[]
    if len(rows)!=len(LINES):raise ValueError('Use the metal-unit lj/cut single-point template with one run 0')
    for i,(row,pattern) in enumerate(zip(rows,LINES)):
        m=re.fullmatch(pattern if i in (4,5,6,7) else re.escape(pattern),row)
        if not m:raise ValueError(f'Unsupported LAMMPS single-point command on command line {i+1}')
        values.extend(m.groups())
    mass,rc,eps,sigma=map(float,values[:4]);shift=values[4]=='yes'
    if not all(math.isfinite(v) and v>0 for v in (mass,rc,eps,sigma)):raise ValueError('Use positive finite mass, cutoff, epsilon and sigma')
    return {'mass_amu':mass,'cutoff_A':rc,'epsilon_eV':eps,'sigma_A':sigma,'shift':shift}


def sha(path):
    p=Path(path);h=hashlib.sha256()
    with p.open('rb') as source:
        for b in iter(lambda:source.read(1<<20),b''):h.update(b)
    return h.hexdigest()


def runtime(executable):
    """Resolve ELF dependencies in the execution environment without consulting a shell or using PATH."""
    exe=Path(executable).resolve(strict=True)
    with exe.open('rb') as f:header=f.read(20)
    if header[:4]!=b'\x7fELF' or not os.access(exe,os.X_OK):raise ValueError('Register a Linux LAMMPS ELF executable, not a wrapper or command')
    loader={62:'/lib64/ld-linux-x86-64.so.2',183:'/lib/ld-linux-aarch64.so.1'}.get(int.from_bytes(header[18:20],'little'))
    if not loader:raise ValueError('Cannot verify the dynamic loader for this LAMMPS executable')
    clean={k:v for k,v in os.environ.items() if not k.startswith('LD_')};run=subprocess.run([loader,'--list',str(exe)],env=clean,text=True,capture_output=True,timeout=10)
    if run.returncode or 'not found' in run.stdout:raise ValueError('LAMMPS has unresolved binary dependencies in this environment: '+run.stderr[-350:])
    files={};paths=[Path(loader).resolve(strict=True),*(Path(s).resolve(strict=True) for s in re.findall(r'=> (/.+?) \(0x',run.stdout))]
    for p in sorted(set(paths)):files[str(p)]=sha(p)
    return {'program':str(exe),'program_sha256':sha(exe),'libraries':files,'libraries_sha256':hashlib.sha256(json.dumps(files,sort_keys=True).encode()).hexdigest()}


def program():
    p=os.environ.get('AIMATTERLAB_LMP_EXECUTABLE','');expected=os.environ.get('AIMATTERLAB_LMP_SHA256','')
    if not Path(p).is_absolute() or sha(p)!=expected:raise ValueError('Select the registered LAMMPS executable')
    return p


def inputs(root,cfg,params):
    import numpy as np
    from ase.io.trajectory import Trajectory
    c=cfg['MainCalculator'];stage=c['jobPrefix'];symbols=cfg.get('symbols');path=root/'inputFold'/stage/'in.scf'
    if params.get('mode')!='scf' or c.get('mode')!='serial' or c.get('units')!='metal' or set(c)-{'calculator','jobPrefix','mode','units','pressure'} or not isinstance(symbols,list) or len(symbols)!=1:raise ValueError('Select a single-element serial LAMMPS single point with units: metal; bind the program in the environment')
    p=c.get('pressure',params.get('pressure',0));settings=template(path.read_text());exe=program()
    if type(p) not in (float,int) or not math.isfinite(p):raise ValueError('External pressure must be finite (GPa)')
    with Trajectory(root/'structures.traj') as frames:
        if not 1<=len(frames)<=1000:raise ValueError('Empty or oversized LAMMPS batch')
        for a in frames:
            cell=a.cell.array
            if not a.pbc.all() or a.constraints or not 1<=len(a)<=256 or set(a.get_chemical_symbols())!=set(symbols) or not np.isfinite(a.positions).all() or not np.isfinite(cell).all() or not np.all(np.diag(cell)>0) or not np.allclose(np.triu(cell,1),0,atol=1e-12,rtol=0):raise ValueError('Use unconstrained periodic coordinates and an orthorhombic or restricted triclinic cell (a along +x, b in xy); keep output components in the input basis')
    return {'calculator':'lammps','stage':stage,'program':exe,'program_sha256':sha(exe),'template_sha256':sha(path),'pressure_GPa':p,**settings}


def main():
    import magus.calculators.lammps as lm
    from magus.entrypoints.main import main as native
    from magus_cpu_input import mapping
    from magus_cpu_output import publish
    root=Path.cwd();cfg=mapping(root/'config.yaml',None);expected=inputs(root,cfg,{'mode':'scf'});exe=program();rt=runtime(exe);constructor=lm.LammpsCalculator.__init__;once=lm.calc_lammps_once;rows=[]
    if rt['libraries_sha256']!=os.environ.get('AIMATTERLAB_LMP_LIBRARIES'):raise ValueError('LAMMPS linked libraries changed after review')
    def init(calc,**kwargs):
        constructor(calc,**kwargs);calc.lammps_setup['exe_cmd']=shlex.quote(exe)+' -in in.lammps -log log.lammps -screen none'
    def save(setup,a):
        parent=Path.cwd();folder=parent/f'frame-{len(rows):04d}';folder.mkdir();src=parent/'in.lammps'
        if sha(src)!=expected['template_sha256'] or setup['units']!='metal' or setup['atom_style']!='atomic':raise ValueError('Different LAMMPS template or data units')
        shutil.copyfile(src,folder/'in.lammps');os.chdir(folder)
        try:out=once(setup,a)
        finally:os.chdir(parent)
        if out is None:raise ValueError('LAMMPS failed in '+folder.name+'; inspect its log.lammps')
        rows.append(folder.relative_to(root).as_posix());return out
    lm.LammpsCalculator.__init__=init;lm.calc_lammps_once=save
    try:native()
    finally:lm.LammpsCalculator.__init__=constructor;lm.calc_lammps_once=once
    if rt!=runtime(exe):raise ValueError('LAMMPS program or libraries changed during this batch')
    publish(root/'lammps-runtime.json',json.dumps({**rt,'directories':rows},sort_keys=True).encode())


def observe(root,cfg,params):
    import numpy as np
    from ase.io.trajectory import Trajectory
    from ase.io.lammpsrun import read_lammps_dump_text
    from ase.units import GPa
    from magus_cpu_output import identity,publish
    bound=inputs(root,cfg,params);rt=json.loads((root/'lammps-runtime.json').read_bytes());dirs=rt.pop('directories');rows=[];files={};versions=set()
    if rt!=runtime(program()):raise ValueError('LAMMPS runtime differs from completed evaluation')
    with Trajectory(root/'structures.traj') as before,Trajectory(root/'out.traj') as after:
        if len(before)!=len(after) or len(dirs)!=len(before):raise ValueError('Incomplete LAMMPS batch')
        for i,(a,b) in enumerate(zip(before,after)):
            d=f"calcFold/{bound['stage']}/frame-{i:04d}";folder=root/d
            if dirs[i]!=d:raise ValueError('Wrong LAMMPS native frame directory')
            for n in ('in.lammps','data','log.lammps','out.dump'):files[d+'/'+n]=identity(folder/n,root)
            if files[d+'/in.lammps']['sha256']!=bound['template_sha256']:raise ValueError('Different executed template')
            log=(folder/'log.lammps').read_text();header='Step Temp Press PotEng TotEng Pxx Pyy Pzz Pyz Pxz Pxy';lines=log.splitlines();hits=[k for k,line in enumerate(lines) if ' '.join(line.split())==header];version=re.search(r'^LAMMPS \(([^\n]+)\)',log,re.M)
            if len(hits)!=1 or not version or 'Total wall time:' not in log or not lines[hits[0]+2].startswith('Loop time of'):raise ValueError('Expected one completed run 0 thermo record')
            vals=np.fromstring(lines[hits[0]+1],sep=' ');versions.add(version[1]);order=np.argsort(a.get_scaled_positions()[:,2]);symbols=cfg['symbols']
            with (folder/'out.dump').open() as f:dump=read_lammps_dump_text(f,specorder=symbols)
            if len(vals)!=11 or vals[0]!=0 or not np.isfinite(vals).all():raise ValueError('Invalid LAMMPS thermo row')
            stress=-vals[[5,6,7,8,9,10]]*1e-4;e=vals[3];forces=np.asarray(b.info['forces']);h=(e+bound['pressure_GPa']*GPa*b.get_volume())/len(b)
            # Native sorts by fractional z and LAMMPS may wrap into the cell. Preserve its order and record the inverse correspondence.
            delta=(b.positions-a.positions[order])@np.linalg.inv(a.cell.array);delta-=np.rint(delta)
            if not np.array_equal(b.numbers,a.numbers[order]) or not b.pbc.all() or not np.allclose(b.cell,a.cell,rtol=0,atol=1e-9) or np.max(np.abs(delta@a.cell.array))>1e-8 or not np.array_equal(b.positions,dump.positions) or not np.array_equal(forces,dump.get_forces()) or b.info['energy']!=e or not np.allclose(b.info['stress'],stress,rtol=1e-13,atol=1e-12) or abs(h-b.info['enthalpy'])>5.1e-7:raise ValueError('LAMMPS dump/thermo and native MAGUS frame do not agree')
            rows.append({'frame':i,'formula':b.get_chemical_formula(),'output_to_input':order.tolist(),'energy_eV':e,'enthalpy_eV_atom':b.info['enthalpy'],'max_force_eV_A':float(np.linalg.norm(forces,axis=1).max()),'tensile_stress_GPa':stress.tolist(),'directory':d})
    if len(versions)!=1:raise ValueError('Different LAMMPS versions in batch')
    result={**bound,'mode':'scf','units':'metal','version':versions.pop(),'libraries_sha256':rt['libraries_sha256'],'frames':rows,'config_sha256':sha(root/'config.yaml'),'input_sha256':sha(root/'structures.traj'),'output_sha256':sha(root/'out.traj'),'files':files};publish(root/REPORT,json.dumps(result,allow_nan=False,sort_keys=True).encode());return result

if __name__=='__main__':
    sys.path.insert(0,str(Path(__file__).resolve().parent));main()
