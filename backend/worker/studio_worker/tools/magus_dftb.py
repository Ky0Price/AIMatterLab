"""Run the pinned DFTBCalculator with explicit SCC and ordered Slater–Koster files."""
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shlex
import shutil
import sys

REPORT='dftb-results.json'
TRACE='dftb-loaded.json'
ANG={'C':'p','H':'s'}
VALENCE={'C':4,'H':1}

def sha(p):
    h=hashlib.sha256()
    with Path(p).open('rb') as f:
        while chunk:=f.read(1<<20):h.update(chunk)
    return h.hexdigest()

def executable(path):
    p=Path(path)
    if not p.is_absolute() or p.resolve(strict=True)!=p or not p.is_file() or not os.access(p,os.X_OK):raise ValueError('Register an absolute DFTB+ executable path')
    with p.open('rb') as f:header=f.read(20)
    if header[:6]!=b'\x7fELF\x02\x01':raise ValueError('Register a 64-bit Linux DFTB+ executable, not a command')
    return {'program':str(p),'program_sha256':sha(p)}

def program():
    rt=executable(os.environ.get('AIMATTERLAB_DFTB_EXECUTABLE',''))
    if rt['program_sha256']!=os.environ.get('AIMATTERLAB_DFTB_SHA256'):raise ValueError('DFTB+ no longer matches the reviewed executable')
    return rt

def settings(opts,symbols):
    if not isinstance(symbols,list) or not 1<=len(symbols)==len(set(symbols))<=2 or set(symbols)-ANG.keys():raise ValueError('Select H, C or both with ordered SKF pairs')
    fields={'kpts','Hamiltonian_SCC','Hamiltonian_SCCTolerance','Hamiltonian_MaxSCCIterations',*('Hamiltonian_MaxAngularMomentum_'+s for s in symbols)}
    if isinstance(opts,dict) and ('Hamiltonian_Differentiation_' in opts or 'Hamiltonian_Differentiation_Delta' in opts):
        fields|={'Hamiltonian_Differentiation_','Hamiltonian_Differentiation_Delta','ParserOptions_ParserVersion','Analysis_','Analysis_PrintForces'}
        if opts.get('Analysis_')!='' or opts.get('Analysis_PrintForces')!='Yes':raise ValueError('Parser 14 requires Analysis_PrintForces: Yes and Analysis_: an empty string')
        if opts.get('ParserOptions_ParserVersion')!=14 or type(opts['ParserOptions_ParserVersion']) is not int:raise ValueError('With explicit FiniteDiff use ParserOptions_ParserVersion: 14 (DFTB+ 24.1)')
        delta=opts.get('Hamiltonian_Differentiation_Delta')
        if opts.get('Hamiltonian_Differentiation_')!='FiniteDiff' or type(delta) not in (float,int) or not math.isfinite(delta) or delta<=0:raise ValueError('Use FiniteDiff and a positive finite Delta (Bohr) together')
    if not isinstance(opts,dict) or set(opts)!=fields or opts['Hamiltonian_SCC']!='Yes' or any(opts['Hamiltonian_MaxAngularMomentum_'+s]!=ANG[s] for s in symbols):raise ValueError('Select SCC DFTB, explicit k mesh, and matching H:s / C:p basis. Commands, file paths and free-form HSD are not template fields.')
    mesh=opts['kpts'];tol=opts['Hamiltonian_SCCTolerance'];limit=opts['Hamiltonian_MaxSCCIterations']
    if not isinstance(mesh,list) or len(mesh)!=3 or not all(type(k) is int and 1<=k<=16 for k in mesh) or type(tol) not in (float,int) or not math.isfinite(tol) or tol<=0 or type(limit) is not int or not 1<=limit<=2000:raise ValueError('Use a positive SCC tolerance, bounded iteration count and three positive integer k-grid dimensions')
    return {'kpts':mesh,'scc_tol':tol,'max_scc_iterations':limit,'requested_delta_bohr':opts.get('Hamiltonian_Differentiation_Delta')}

def inputs(root,cfg,params):
    import numpy as np
    from ase.io.trajectory import Trajectory
    if __package__:from .magus_cpu_input import mapping
    else:from magus_cpu_input import mapping
    c=cfg['MainCalculator'];stage=c['jobPrefix'];symbols=cfg.get('symbols');base='inputFold/'+stage+'/';p=c.get('pressure',params.get('pressure',0))
    if params.get('mode')!='scf' or c.get('calculator')!='dftb' or c.get('mode')!='serial' or set(c)-{'calculator','mode','jobPrefix','pressure'} or type(p) not in (float,int) or not math.isfinite(p):raise ValueError('Use one serial DFTB SCC single-point stage at finite pressure')
    opts=mapping(root/(base+'dftb.yaml'),None);q=settings(opts,symbols);files={}
    for a in symbols:
        for b in symbols:
            n=base+a+'-'+b+'.skf';path=root/n
            if not path.is_file() or path.resolve()!=path or not 32<path.stat().st_size<=16<<20:raise ValueError('Missing or invalid ordered Slater–Koster pair: '+n)
            files[n]=sha(path)
    with Trajectory(root/'structures.traj') as frames:
        if not 1<=len(frames)<=128:raise ValueError('Use 1–128 DFTB input frames')
        for a in frames:
            if not 1<=len(a)<=256 or not a.pbc.all() or a.constraints or a.cell.rank!=3 or not np.isfinite(a.positions).all() or not np.isfinite(a.cell.array).all() or a.get_volume()<=0 or set(a.get_chemical_symbols())-set(symbols) or np.any(a.get_initial_charges()) or np.any(a.get_initial_magnetic_moments()) or any(k in a.info for k in ('charge','spin','multiplicity','uhf')) or sum(VALENCE[x] for x in a.get_chemical_symbols())%2:raise ValueError('Select neutral, spin-unpolarized even-electron H/C geometries in finite three-dimensional periodic cells')
    return {'calculator':'dftb','stage':stage,'pressure_GPa':p,'sk_files':files,'template':base+'dftb.yaml','template_sha256':sha(root/(base+'dftb.yaml')),**q,**program()}

def main():
    from ase.calculators.dftb import Dftb
    from magus.calculators.dftbplus import DFTBCalculator
    from magus.entrypoints.main import main as native
    from magus_cpu_input import mapping
    from magus_cpu_output import publish
    root=Path.cwd();cfg=mapping(root/'config.yaml',None);params={'mode':'scf'}
    if '--pressure' in sys.argv:params['pressure']=int(sys.argv[sys.argv.index('--pressure')+1])
    q=inputs(root,cfg,params);stage=q['stage'];opts=mapping(root/q['template'],None);dirs=[];init=DFTBCalculator.__init__;scf=DFTBCalculator.scf_
    class RecordedDftb(Dftb):
        def __init__(self,atoms,**kw):
            if kw!=opts:raise ValueError('Native DFTB options differ from the staged template')
            name=f'calcFold/{stage}/frame-{len(dirs):04}';folder=root/name;folder.mkdir();dirs.append(name)
            super().__init__(atoms=atoms,label='dftb',directory=str(folder),slako_dir='../../../inputFold/'+stage+'/',command=shlex.quote(q['program'])+' > PREFIX.out',**kw)
        def read_results(self):
            # ASE deletes results.tag after reading. Retain the original bytes of the last call including forces.
            shutil.copyfile(Path(self.directory)/'results.tag',Path(self.directory)/'native-results.tag');super().read_results()
    def bind(calc,**kw):
        init(calc,**kw)
        if calc.ase_calc_type is not Dftb or calc.pressure!=q['pressure_GPa']:raise ValueError('Wrong native DFTB stage or pressure')
        calc.ase_calc_type=RecordedDftb
    def clean(calc,frames):
        batch=[]
        for a in frames:
            b=a.copy();b.calc=None
            for key in ('energy','forces','stress','enthalpy'):b.info.pop(key,None)
            batch.append(b)
        results=scf(calc,batch)
        if len(results)!=len(batch) or any(not all(k in b.info for k in ('energy','forces','stress','enthalpy')) for b in results):raise ValueError('DFTB+ did not return all single-point labels; inspect the per-frame dftb.out and detailed.out')
        return results
    DFTBCalculator.__init__=bind;DFTBCalculator.scf_=clean
    try:native()
    finally:DFTBCalculator.__init__=init;del DFTBCalculator.scf_
    if q!=inputs(root,cfg,params):raise ValueError('DFTB environment or SKF files changed during computation')
    publish(root/TRACE,json.dumps({'directories':dirs,'reviewed':q},sort_keys=True).encode())

def tags(path):
    import numpy as np
    blocks={};key=None
    for line in path.read_text().splitlines():
        if ':' in line:
            k,typ,rank,dim=[s.strip() for s in line.split(':')];shape=tuple(map(int,dim.split(','))) if dim else ()
            if k in blocks or len(shape)!=int(rank):raise ValueError('Unexpected DFTB results.tag header')
            blocks[k]=[shape,[]];key=k
        elif key:blocks[key][1].extend(line.split())
    result={}
    for k,(shape,values) in blocks.items():
        if k not in {'forces','stress','gross_atomic_charges','eigenvalues','filling','cell_volume','total_energy','number_of_electrons'}:continue
        a=np.asarray(values,dtype=float).reshape(tuple(reversed(shape)))
        if not np.isfinite(a).all():raise ValueError('Nonfinite DFTB label: '+k)
        result[k]=a
    return result

def observe(root,cfg,params):
    import numpy as np
    from ase.io import read
    from ase.io.trajectory import Trajectory
    from ase.units import Hartree,Bohr,GPa
    from magus_cpu_output import identity,publish
    q=inputs(root,cfg,params);trace=json.loads((root/TRACE).read_bytes());rows=[];files={};versions=set();template=q['template'];bound={n:sha(root/n) for n in ('config.yaml','structures.traj',template,*q['sk_files'])}
    if trace['reviewed']!=q:raise ValueError('Executed DFTB settings differ from the staged model')
    with Trajectory(root/'structures.traj') as before,Trajectory(root/'out.traj') as after:
        for i,(a,b,d) in enumerate(zip(before,after,trace['directories'],strict=True)):
            if d!=f"calcFold/{q['stage']}/frame-{i:04}":raise ValueError('Incorrect DFTB frame directory')
            folder=root/d
            for n in ('dftb_in.hsd','dftb_pin.hsd','geo_end.gen','dftb.out','detailed.out','native-results.tag'):files[d+'/'+n]=identity(folder/n,root)
            g=read(folder/'geo_end.gen');text=(folder/'dftb.out').read_text();detail=(folder/'detailed.out').read_text();v=re.search(r'DFTB\+ release ([\w.\-]+)',text);last=re.findall(r'^\s*(\d+)\s+[-+.\d]+E[+-]\d+\s+[-+.\d]+E[+-]\d+\s+([-+.\d]+E[+-]\d+)\s*$',text,re.M);z=tags(folder/'native-results.tag');n=len(a);ne=sum(VALENCE[x] for x in a.get_chemical_symbols());vals=z['eigenvalues']*Hartree;fill=z['filling'];charges=z['gross_atomic_charges'];force=z['forces']*Hartree/Bohr;stress=-z['stress'].ravel()[[0,4,8,5,2,1]]*Hartree/Bohr**3;e=float(z['total_energy'])*Hartree;h=(e+q['pressure_GPa']*GPa*a.get_volume())/n
            hsd=(folder/'dftb_in.hsd').read_text();mesh=q['kpts'];matrix=re.search(r'KPointsAndWeights\s*=\s*SupercellFolding\s*\{([^}]+)\}',hsd)
            if (not matrix or not np.array_equal(np.fromstring(matrix[1],sep=' '),np.r_[np.diag(mesh).ravel(),[.5 if k%2==0 else 0 for k in mesh]]) or not 1<=vals.shape[1]<=math.prod(mesh) or not re.search(r'Prefix\s*=\s*'+re.escape('../../../inputFold/'+q['stage']+'/')+r'\s',hsd)):
                raise ValueError('DFTB actual k mesh or Slater–Koster directory differs from its template')
            deriv=re.search(r'Differentiation\s*=\s*FiniteDiff\s*\{\s*Delta\s*=\s*([\d.Ee+\-]+)',(folder/'dftb_pin.hsd').read_text())
            if not deriv or (q['requested_delta_bohr'] is not None and not math.isclose(float(deriv[1]),q['requested_delta_bohr'],rel_tol=1e-10)):raise ValueError('DFTB processed derivative settings differ from the template')
            if not v or not last or not re.search(r'^\s*SCC converged\s*$',detail,re.M) or float(last[-1][1])>q['scc_tol']*1.00001 or int(last[-1][0])>q['max_scc_iterations']:raise ValueError('DFTB SCC did not converge in frame '+str(i+1))
            versions.add(v[1]);bands=vals[fill>1.999999];empty=vals[fill<1.e-6];integral=(np.count_nonzero(fill>1.999999)+np.count_nonzero(fill<1.e-6)==fill.size)
            if not (all(np.array_equal(a.numbers,x.numbers) and np.allclose(a.positions,x.positions,atol=2e-9,rtol=0) and np.allclose(a.cell,x.cell,atol=2e-9,rtol=0) for x in (b,g)) and np.allclose(float(z['cell_volume'])*Bohr**3,a.get_volume(),rtol=5e-7,atol=1e-10) and charges.shape==(n,) and abs(sum(charges))<2e-6 and abs(z['number_of_electrons'].sum()-ne)<1e-7 and vals.shape==fill.shape and vals.shape[0]==1 and np.isclose(b.info['energy'],e,atol=2e-8,rtol=0) and np.isclose(b.info['enthalpy'],h,atol=2e-8,rtol=0) and force.shape==(n,3) and np.allclose(b.info['forces'],force,atol=1e-8,rtol=0) and np.allclose(b.info['stress'],stress,atol=1e-9,rtol=0)):raise ValueError('DFTB tag, geometry, labels or electron count disagree with the native trajectory')
            rows.append({'frame':i,'delta_bohr':float(deriv[1]),'formula':a.get_chemical_formula(),'energy_eV':e,'enthalpy_eV_atom':float(b.info['enthalpy']),'iterations':int(last[-1][0]),'scc_error':float(last[-1][1]),'charges_e':charges.tolist(),'valence_electrons':ne,'sampled_kpoints':int(vals.shape[1]),'sampled_gap_eV':float(empty.min()-bands.max()) if integral and bands.size and empty.size else None,'max_force_eV_A':float(np.linalg.norm(force,axis=1).max())})
    if len(versions)!=1:raise ValueError('Missing or inconsistent DFTB+ versions')
    result={**q,'version':versions.pop(),'frames':rows,'inputs':bound,'output_sha256':sha(root/'out.traj'),'files':files};publish(root/REPORT,json.dumps(result,sort_keys=True,allow_nan=False).encode());return result

if __name__=='__main__':
    sys.path.insert(0,str(Path(__file__).resolve().parent));main()
