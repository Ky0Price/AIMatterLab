"""Bind a fitted, inline, single-species distance_2b GAP to the pinned native QUIPCalculator."""
import json
import math
from pathlib import Path
import re
import subprocess
import sys
from xml.etree import ElementTree as ET

import numpy as np

if __name__=='__main__':sys.path.insert(0,str(Path(__file__).resolve().parent))
if __package__:from . import magus_quip as quip
else:import magus_quip as quip

REPORT='gap-results.json'
LOADED='gap-loaded.json'
MODEL='gap.xml'
LIMIT=128*1024


def radial_model(data):
    """Inspect the same single fitted coordinate the Fortran parser will use. Never resolve sidecars."""
    from ase.data import chemical_symbols
    if not 0<len(data)<=LIMIT or not data.isascii() or re.search(rb'<!\s*(?:DOCTYPE|ENTITY)|<\?|\x00',data,re.I):raise ValueError('Use a self-contained ASCII fitted GAP XML without external definitions')
    try:root=ET.fromstring(data)
    except ET.ParseError as exc:raise ValueError('Malformed GAP XML') from exc
    def attrs(node,required):
        if node is None or set(node.attrib)!=set(required.split()):raise ValueError('Unexpected or missing attribute in fitted radial GAP XML')
    def finite(s):
        if not isinstance(s,str) or not re.fullmatch(r'[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?',s.strip()):raise ValueError('Invalid fitted GAP coefficient')
        v=float(s)
        if not math.isfinite(v):raise ValueError('Nonfinite fitted GAP coefficient')
        return v
    label=root.tag
    if not re.fullmatch(r'GAP_[A-Za-z0-9_]{1,90}',label) or root.attrib or [n.tag for n in root]!=['Potential','GAP_params']:raise ValueError('Expected one gap_fit model with an explicit Potential and GAP_params')
    if any((node.tail or '').strip() or (len(node) and (node.text or '').strip()) for node in root.iter()):raise ValueError('Unexpected GAP model contents')
    potential,params=root;attrs(potential,'label init_args');attrs(params,'label gap_version')
    if len(potential) or potential.attrib!={'label':label,'init_args':'IP GAP label='+label} or params.get('label')!=label or not re.fullmatch(r'\d{1,15}',params.get('gap_version','')):raise ValueError('Inconsistent GAP initialization or model label')
    if [x.tag for x in params] not in (['GAP_data','gpSparse'],['GAP_data','gpSparse','command_line']):raise ValueError('Use inline sparse points, no external data or core potential')
    if len(params)==3 and (params[2].attrib or len(params[2])):raise ValueError('Unexpected training metadata in GAP XML')
    offsets,gp=params[:2];attrs(offsets,'do_core');attrs(gp,'label n_coordinate fitted')
    if offsets.get('do_core')!='F' or gp.attrib!={'label':label,'n_coordinate':'1','fitted':'T'} or len(gp)!=1 or gp[0].tag!='gpCoordinates':raise ValueError('Select a fitted single-coordinate radial GAP without a core potential')
    e0={}
    for row in offsets:
        attrs(row,'Z value');z=int(row.get('Z'))
        if row.tag!='e0' or len(row) or not 1<=z<len(chemical_symbols) or z in e0:raise ValueError('Invalid GAP atomic reference energy')
        e0[z]=finite(row.get('value'))
    c=gp[0];attrs(c,'label dimensions signal_variance signal_mean sparsified n_permutations covariance_type n_sparseX');n=int(c.get('n_sparseX'))
    if not 1<=n<=1024 or any(c.get(k)!=v for k,v in {'label':label+'1','dimensions':'1','sparsified':'T','n_permutations':'1','covariance_type':'1'}.items()) or finite(c.get('signal_mean'))!=0 or finite(c.get('signal_variance'))<=0:raise ValueError('Use a squared-exponential kernel and one to 1024 inline sparse distances')
    if [v.tag for v in c]!=['theta','descriptor','permutation']+['sparseX']*n or any(len(v) for v in c):raise ValueError('GAP sparse coordinate count or layout differs')
    theta,descriptor,perm=c[:3];attrs(theta,'');attrs(descriptor,'');attrs(perm,'i');length=finite(theta.text)
    if length<=0 or perm.get('i')!='1' or (perm.text or '').strip()!='1':raise ValueError('Unsupported GAP distance kernel scale or permutation')
    tokens=(descriptor.text or '').split();opts={}
    for token in tokens[1:]:
        k,sep,v=token.partition('=')
        if not sep or k in opts:raise ValueError('Invalid or duplicate radial descriptor parameter')
        opts[k]=v
    keys={'cutoff','cutoff_transition_width','Z1','Z2','covariance_type','delta','theta_uniform','sparse_method','n_sparse'}
    if not tokens or tokens[0]!='distance_2b' or set(opts)-keys or not {'Z1','Z2','cutoff','cutoff_transition_width'}<=set(opts) or opts['Z1']!=opts['Z2'] or opts.get('covariance_type','ard_se')!='ard_se':raise ValueError('Expected one same-element distance_2b descriptor with explicit cutoff and transition width')
    if 'sparse_method' in opts and opts['sparse_method'] not in ('uniform','cur_points','random','fps','kmeans','pivot'):raise ValueError('Unsupported fitted radial sparse selection metadata')
    z=int(opts['Z1']);cut=finite(opts['cutoff']);width=finite(opts['cutoff_transition_width']);signal=finite(c.get('signal_variance'))
    if z not in e0 or not 0<width<=cut or ('delta' in opts and not math.isclose(finite(opts['delta']),signal,rel_tol=1e-12)) or ('theta_uniform' in opts and not math.isclose(finite(opts['theta_uniform']),length,rel_tol=1e-12)) or ('n_sparse' in opts and int(opts['n_sparse'])!=n):raise ValueError('Inconsistent radial GAP species, cutoff, or fitted kernel metadata')
    ds=[];alphas=[]
    for i,v in enumerate(c[3:],1):
        attrs(v,'i alpha sparseCutoff');r=finite(v.text);alpha=finite(v.get('alpha'));sw=finite(v.get('sparseCutoff'))
        if int(v.get('i'))!=i or not 0<r<=cut or not 0<=sw<=1:raise ValueError('Invalid embedded sparse distance or taper')
        ds.append(r);alphas.append(alpha)
    return {'model_family':'gap-distance-2b','label':label,'declared_elements':[chemical_symbols[z]],'sparse_count':n,'sparse_range_A':[min(ds),max(ds)],'cutoff_A':cut,'transition_width_A':width,'theta_A':length,'kernel_amplitude_eV':signal,'e0_eV':e0[z],'nonzero_weights':sum(a!=0 for a in alphas)}


def inputs(root,cfg,params):
    from ase.io.trajectory import Trajectory
    if __package__:from .magus_cpu_input import mapping
    else:from magus_cpu_input import mapping
    c=cfg['MainCalculator'];stage=c['jobPrefix'];folder=root/'inputFold'/stage;path=folder/MODEL;rel=path.relative_to(root).as_posix();p=c.get('pressure',params.get('pressure',0))
    if params.get('mode')!='scf' or c.get('calculator')!='quip' or c.get('mode')!='serial' or set(c)-{'calculator','jobPrefix','mode','pressure'} or cfg.get('structureType','bulk')!='bulk' or type(p) not in (int,float) or not math.isfinite(p):raise ValueError('Use a serial QUIP bulk single point and finite external pressure')
    if mapping(folder/'quip.yaml',{'args_str','param_filename'})!={'args_str':'IP GAP','param_filename':rel}:raise ValueError('Bind args_str: IP GAP and the staged inputFold/<stage>/gap.xml')
    if path.resolve()!=path or not path.is_file() or path.stat().st_size>LIMIT:raise ValueError('Bind the inline radial GAP XML (up to 128 KiB)')
    model=radial_model(path.read_bytes());elements=model['declared_elements']
    if cfg.get('symbols')!=elements:raise ValueError('Configured elements differ from the fitted GAP descriptor')
    with Trajectory(root/'structures.traj') as frames:
        if not 1<=len(frames)<=256:raise ValueError('Use one to 256 frames for radial GAP inference')
        for a in frames:
            if not 1<=len(a)<=256 or a.constraints or not a.pbc.all() or a.cell.rank!=3 or not a.get_volume()>0 or not np.isfinite(a.cell).all() or not np.isfinite(a.positions).all() or set(a.get_chemical_symbols())!=set(elements):raise ValueError('Use finite unconstrained periodic structures covered by this GAP descriptor')
    return {**model,'stage':stage,'model':rel,'active_elements':elements,'model_sha256':quip.digest(path),'template_sha256':quip.digest(folder/'quip.yaml'),'pressure_GPa':p}


def main():
    import quippy
    from magus.calculators.quip import QUIPCalculator
    from magus.entrypoints.main import main as native
    from magus_cpu_input import mapping
    from magus_cpu_output import publish
    root=Path.cwd();model=inputs(root,mapping(root/'config.yaml',None),{'mode':'scf'});identity=quip.runtime();fn='f90wrap_potential_module__potential_filename_initialise';original=getattr(quippy._quippy,fn);scf=QUIPCalculator.scf_;loads=[];rows=[]
    def load(*args,**kw):
        p=Path(kw['param_filename']).resolve(strict=True)
        if args or kw.get('args_str')!='IP GAP' or p!=root/model['model'] or quip.digest(p)!=model['model_sha256']:raise ValueError('Wrong model at the QUIP Fortran file initializer')
        handle=original(*args,**kw);loads.append(quip.digest(p));return handle
    def batch(calc,atoms):
        pot=calc.scf_calc
        if type(pot) is not quippy.potential.Potential or pot.args_str!='IP GAP' or loads!=[model['model_sha256']]*2 or not math.isclose(pot._quip_potential.cutoff(),model['cutoff_A'],abs_tol=1e-10,rel_tol=0):raise ValueError('Native GAP model or cutoff differs from the reviewed XML')
        out=[]
        for a in atoms:
            b=a.copy();b.info={k:v for k,v in b.info.items() if k not in ('energy','forces','stress','enthalpy','quip_site_energies_eV')};b=scf(calc,[b])[0]
            if not all(k in b.info for k in ('energy','forces','stress','enthalpy')):raise ValueError('Incomplete native GAP labels')
            virial=np.asarray(pot.extra_results['config']['virial']).copy();site=pot.get_potential_energies(b);b.info['quip_site_energies_eV']=site;rows.append({'site_eV':site.tolist(),'virial_eV':virial.tolist()});out.append(b)
        return out
    setattr(quippy._quippy,fn,load);QUIPCalculator.scf_=batch
    try:native()
    finally:setattr(quippy._quippy,fn,original);QUIPCalculator.scf_=scf
    if not rows or quip.runtime()!=identity:raise ValueError('GAP runtime changed during calculation')
    publish(root/LOADED,json.dumps({'runtime':identity,'loads':loads,'rows':rows},allow_nan=False,sort_keys=True).encode())


def observe(root,cfg,params):
    from ase.io.trajectory import Trajectory
    from ase.units import GPa
    from magus_cpu_output import publish
    model=inputs(root,cfg,params);ld=json.loads((root/LOADED).read_bytes());rt=json.loads(subprocess.check_output([sys.executable,'-I','-B',str(Path(quip.__file__).resolve()),'identity'],text=True,timeout=25));rows=[]
    if ld['runtime']!=rt or ld['loads']!=[model['model_sha256']]*2:raise ValueError('Loaded GAP XML or compiled runtime differs')
    with Trajectory(root/'structures.traj') as before,Trajectory(root/'out.traj') as after:
        for i,(a,b,item) in enumerate(zip(before,after,ld['rows'],strict=True)):
            e=float(b.info['energy']);h=float(b.info['enthalpy']);f=np.asarray(b.info['forces']);s=np.asarray(b.info['stress']);site=np.asarray(item['site_eV']);v=np.asarray(item['virial_eV']);ref=(e+model['pressure_GPa']*GPa*a.get_volume())/len(a)
            if (any(not np.array_equal(x,y) for x,y in [(a.positions,b.positions),(a.cell.array,b.cell.array),(a.numbers,b.numbers),(a.pbc,b.pbc)]) or f.shape!=(len(a),3) or s.shape!=(6,) or v.shape!=(3,3) or site.shape!=(len(a),) or not all(np.isfinite(x).all() for x in (f,s,v,site,[e,h,ref])) or abs(site.sum()-e)>1e-9*len(a) or not np.array_equal(site,b.info['quip_site_energies_eV']) or not np.allclose(s,-v.flat[[0,4,8,5,2,1]]/a.get_volume(),atol=1e-9,rtol=1e-9) or abs(h-ref)>1e-8):raise ValueError('GAP site energies, native labels, virial or geometry differ')
            rows.append({'frame':i,'formula':a.get_chemical_formula(),'symbols':a.get_chemical_symbols(),'energy_eV':e,'enthalpy_eV_atom':h,'site_eV':site.tolist(),'max_force_eV_A':float(np.linalg.norm(f,axis=1).max()),'stress_eV_A3':s.tolist()})
    q={**model,'calculator':'quip','mode':'scf','runtime':rt,'frames':rows,'config_sha256':quip.digest(root/'config.yaml'),'input_sha256':quip.digest(root/'structures.traj'),'output_sha256':quip.digest(root/'out.traj')};publish(root/REPORT,json.dumps(q,allow_nan=False,sort_keys=True).encode());return q

if __name__=='__main__':main()
