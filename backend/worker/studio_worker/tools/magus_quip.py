"""Native QUIPCalculator: bind a self-contained SW parameter file and retain per-site energies and virial."""
import hashlib
import itertools
import json
import math
import re
import sys
from importlib import metadata
from pathlib import Path
from xml.etree import ElementTree as ET

import numpy as np

REPORT='quip-results.json'
LOADED='quip-loaded.json'
MODEL='potential.xml'


def digest(path):
    h=hashlib.sha256()
    with Path(path).open('rb') as stream:
        for b in iter(lambda:stream.read(1<<20),b''):h.update(b)
    return h.hexdigest()


def runtime():
    import ase,quippy,quippy.potential,quippy.convert,quippy.potential_module
    from magus.calculators import quip as plugin
    import f90wrap.runtime
    mapped={Path(p[5]).resolve() for row in Path('/proc/self/maps').read_text().splitlines() if len(p:=row.split(maxsplit=5))==6 and p[5].startswith('/')}
    ext=Path(quippy._quippy.__file__).resolve();files={m.__name__:digest(m.__file__) for m in (plugin,quippy.potential,quippy.convert,quippy.potential_module,f90wrap.runtime)}
    for p in mapped:
        if p==ext or 'quippy_ase.libs' in p.parts or 'f90wrap' in p.parts and p.suffix=='.so':files[p.name]=digest(p)
    if ext not in mapped or not any(s.startswith('libPotentials-') for s in files):raise ValueError('Use a registered Linux quippy-ase environment with its loaded QUIP potential library')
    return {'quippy_ase':metadata.version('quippy-ase'),'f90wrap':metadata.version('f90wrap'),'ase':ase.__version__,'files':files,'implementation_sha256':hashlib.sha256(json.dumps(files,sort_keys=True).encode()).hexdigest()}


def sw_model(data,active):
    from ase.data import atomic_numbers,chemical_symbols
    if not 0<len(data)<=128*1024 or not data.isascii() or re.search(rb'<!\s*(?:DOCTYPE|ENTITY)|<\?|\x00',data,re.I):raise ValueError('Select a self-contained ASCII SW_params file without XML directives')
    try:root=ET.fromstring(data)
    except ET.ParseError as e:raise ValueError('Malformed SW XML') from e
    if root.tag!='SW_params' or set(root.attrib)-{'label','n_types'} or not re.fullmatch(r'[A-Za-z0-9_.+-]{0,100}',root.get('label','')):raise ValueError('Expected one self-contained SW_params stanza')
    n=int(root.get('n_types','0'))
    if not 1<=n<=16:raise ValueError('Expected one to sixteen SW atomic species')
    types={};pairs={};triplets={}
    for node in root:
        a=node.attrib;t=node.tag
        if len(node) or (t!='comment' and (node.text or '').strip()) or (node.tail or '').strip():raise ValueError('Unexpected contents in SW parameter row')
        if t=='comment' and not a:continue
        if t=='per_type_data' and set(a)=={'type','atomic_num'}:
            i,z=int(a['type']),int(a['atomic_num'])
            if not 1<=i<=n or i in types or not 1<=z<len(chemical_symbols) or z in types.values():raise ValueError('Invalid or duplicate SW species')
            types[i]=z;continue
        if t=='per_pair_data':
            fields=('AA','BB','p','q','a','sigma','eps');keys=('atnum_i','atnum_j');table=pairs
        elif t=='per_triplet_data':
            fields=('lambda','gamma','eps');keys=('atnum_c','atnum_j','atnum_k');table=triplets
        else:raise ValueError('Unknown SW parameter row: '+t)
        if set(a)!=set(fields+keys) or any(not re.fullmatch(r'[+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?',a[k]) for k in fields):raise ValueError('Expected explicit finite nonnegative SW coefficients')
        ids=tuple(int(a[k]) for k in keys);key=ids[:-2]+tuple(sorted(ids[-2:]));v={k:float(a[k]) for k in fields}
        if key in table or any(not math.isfinite(x) for x in v.values()) or t=='per_pair_data' and (min(v['sigma'],v['a'])<=0 or not v['p'].is_integer() or not v['q'].is_integer() or not math.isfinite(v['sigma']*v['a'])):raise ValueError('Invalid or duplicate SW interaction')
        table[key]=v
    if set(types)!=set(range(1,n+1)) or any(z not in types.values() for key in (*pairs,*triplets) for z in key):raise ValueError('SW interaction species and type map disagree')
    if not active or any(s not in atomic_numbers or atomic_numbers[s] not in types.values() for s in active):raise ValueError('Structure element is not declared by the SW model')
    zs=sorted(atomic_numbers[s] for s in active);required=list(itertools.combinations_with_replacement(zs,2))
    if any(k not in pairs for k in required) or any((z,*k) not in triplets for z in zs for k in required):raise ValueError('Missing pair or centered triplet parameters for the selected elements')
    return {'label':root.get('label',''),'declared_elements':[chemical_symbols[types[i]] for i in range(1,n+1)],'active_elements':sorted(active),'pair_rows':len(pairs),'triplet_rows':len(triplets),'cutoff_A':max(v['sigma']*v['a'] for v in pairs.values())}


def inputs(root,cfg,params):
    if __package__:from .magus_cpu_input import mapping
    else:from magus_cpu_input import mapping
    from ase.io.trajectory import Trajectory
    c=cfg['MainCalculator'];stage=c['jobPrefix'];folder=root/'inputFold'/stage;model=folder/MODEL;rel=model.relative_to(root).as_posix();p=c.get('pressure',params.get('pressure',0))
    if (params.get('mode')!='scf' or c.get('calculator')!='quip' or c.get('mode')!='serial' or set(c)-{'calculator','jobPrefix','mode','pressure'} or type(p) not in (float,int) or not math.isfinite(p) or cfg.get('structureType','bulk')!='bulk'):raise ValueError('Use one serial QUIP bulk single-point stage and finite external pressure')
    settings=mapping(folder/'quip.yaml',{'args_str','param_filename'})
    if settings!={'args_str':'IP SW','param_filename':rel}:raise ValueError('Set args_str: IP SW and param_filename to the staged inputFold/<stage>/potential.xml')
    if model.resolve()!=model or not model.is_file() or model.stat().st_size>128*1024:raise ValueError('Bind the regular SW parameter XML in this project')
    symbols=cfg.get('symbols');active=set()
    with Trajectory(root/'structures.traj') as frames:
        if not 1<=len(frames)<=256:raise ValueError('Use one to 256 QUIP frames per batch')
        for a in frames:
            if not 1<=len(a)<=256 or a.constraints or not a.pbc.all() or a.cell.rank!=3 or not np.isfinite(a.positions).all() or not np.isfinite(a.cell).all() or not a.get_volume()>0:raise ValueError('Use finite unconstrained 3D periodic geometries for QUIP stress')
            active.update(a.get_chemical_symbols())
    if not isinstance(symbols,list) or set(symbols)!=active:raise ValueError('Match configured symbols to the species in the QUIP batch')
    return {'stage':stage,'model':rel,'template_sha256':digest(folder/'quip.yaml'),'model_sha256':digest(model),'pressure_GPa':p,**sw_model(model.read_bytes(),active)}


def main():
    import quippy
    from magus.calculators.quip import QUIPCalculator
    from magus.entrypoints.main import main as native
    from magus_cpu_input import mapping
    from magus_cpu_output import publish
    root=Path.cwd();q=inputs(root,mapping(root/'config.yaml',None),{'mode':'scf'});rt=runtime();fn='f90wrap_potential_module__potential_filename_initialise';init=getattr(quippy._quippy,fn);scf=QUIPCalculator.scf_;loaded=[];seen=[]
    def watched(*args,**kw):
        path=Path(kw['param_filename']).resolve(strict=True)
        if args or kw.get('args_str')!='IP SW' or path!=root/q['model'] or digest(path)!=q['model_sha256']:raise ValueError('QUIP Fortran initializer did not receive the reviewed SW potential')
        result=init(*args,**kw);loaded.append(digest(path));return result
    def batch(calc,frames):
        pot=calc.scf_calc
        if type(pot) is not quippy.potential.Potential or pot.args_str!='IP SW' or loaded!=[q['model_sha256']]*2 or abs(float(pot._quip_potential.cutoff())-q['cutoff_A'])>1e-9:raise ValueError('Native plugin or loaded QUIP cutoff differs from the reviewed model')
        out=[]
        for a in frames:
            b=a.copy();b.info={k:v for k,v in b.info.items() if k not in ('energy','forces','stress','enthalpy','quip_site_energies_eV')};one=scf(calc,[b]);b=one[0]
            if not all(k in b.info for k in ('energy','forces','stress','enthalpy')):raise ValueError('Native QUIP single point did not return complete labels')
            virial=np.asarray(pot.extra_results['config']['virial']).copy();site=np.asarray(pot.get_potential_energies(b));b.info['quip_site_energies_eV']=site;seen.append({'site_eV':site.tolist(),'virial_eV':virial.tolist()});out.append(b)
        return out
    setattr(quippy._quippy,fn,watched);QUIPCalculator.scf_=batch
    try:native()
    finally:setattr(quippy._quippy,fn,init);QUIPCalculator.scf_=scf
    if not seen or runtime()!=rt:raise ValueError('No QUIP observations or changed runtime')
    publish(root/LOADED,json.dumps({'runtime':rt,'loads':loaded,'frames':seen},sort_keys=True,allow_nan=False).encode())


def observe(root,cfg,p):
    from ase.io.trajectory import Trajectory
    from ase.units import GPa
    from magus_cpu_output import publish
    # Inspect in the same isolated import order as the execution runtime. The generic ASE trajectory reader
    # may already have loaded SciPy's copies of Fortran libraries before QUIP is imported in this process.
    import subprocess
    q=inputs(root,cfg,p);loaded=json.loads((root/LOADED).read_bytes());rt=json.loads(subprocess.check_output([sys.executable,'-I','-B',str(Path(__file__).resolve()),'identity'],text=True,timeout=25));rows=[]
    if loaded['runtime']!=rt or loaded['loads']!=[q['model_sha256']]*2:raise ValueError('QUIP installed runtime or consumed potential differs')
    with Trajectory(root/'structures.traj') as before,Trajectory(root/'out.traj') as after:
        for i,(a,b,item) in enumerate(zip(before,after,loaded['frames'],strict=True)):
            f=np.asarray(b.info['forces']);s=np.asarray(b.info['stress']);e=float(b.info['energy']);h=float(b.info['enthalpy']);v=np.asarray(item['virial_eV']);local=np.asarray(item['site_eV']);ref=(e+q['pressure_GPa']*GPa*a.get_volume())/len(a)
            if (any(not np.array_equal(x,y) for x,y in [(a.positions,b.positions),(a.cell.array,b.cell.array),(a.numbers,b.numbers),(a.pbc,b.pbc)]) or f.shape!=(len(b),3) or s.shape!=(6,) or v.shape!=(3,3) or local.shape!=(len(b),) or not all(np.isfinite(x).all() for x in (f,s,v,local,np.array([e,h,ref]))) or not np.array_equal(local,b.info['quip_site_energies_eV']) or abs(local.sum()-e)>1e-9*len(b) or not np.allclose(s,-v.flat[[0,4,8,5,2,1]]/a.get_volume(),atol=1e-9,rtol=1e-9) or abs(h-ref)>1e-8):raise ValueError('QUIP site energies, native labels, virial or geometry do not match')
            rows.append({'frame':i,'formula':a.get_chemical_formula(),'symbols':a.get_chemical_symbols(),'energy_eV':e,'enthalpy_eV_atom':h,'site_eV':local.tolist(),'max_force_eV_A':float(np.linalg.norm(f,axis=1).max()),'stress_eV_A3':s.tolist()})
    result={**q,'calculator':'quip','mode':'scf','runtime':rt,'frames':rows,'config_sha256':digest(root/'config.yaml'),'input_sha256':digest(root/'structures.traj'),'output_sha256':digest(root/'out.traj')};publish(root/REPORT,json.dumps(result,allow_nan=False,sort_keys=True).encode());return result

if __name__=='__main__':
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    if sys.argv[1:]==['identity']:print(json.dumps(runtime()))
    else:main()
