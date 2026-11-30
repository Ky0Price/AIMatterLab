"""Bind native MAGUS DP plugins to named, trusted TensorFlow frozen graphs (no project graph execution)."""
from contextlib import contextmanager
import hashlib
from importlib import metadata
import json
import math
import os
from pathlib import Path
import re
import sys

HEX=re.compile(r'[a-f0-9]{64}')
ID=re.compile(r'[A-Za-z0-9][A-Za-z0-9_.+-]{0,79}')


def types_ok(t):
    return isinstance(t,list) and 0<len(t)<=118 and all(isinstance(s,str) and re.fullmatch('[A-Z][a-z]?',s) for s in t) and len(set(t))==len(t)


def installation(program,private=False):
    p=Path(program+'.models.json');limit=128<<10
    if p.resolve(strict=True)!=p or not p.is_file() or not 0<p.stat().st_size<=limit:raise ValueError('Register a bounded, regular DeePMD installation catalog')
    raw=p.read_bytes();d=json.loads(raw);models=d.get('models',{});versions=d.get('versions')
    if d.get('schema')!='aimatterlab-deepmd-tf-v1' or not HEX.fullmatch(str(d.get('program_sha256'))) or not isinstance(models,dict) or not 1<=len(models)<=128 or not isinstance(versions,dict) or set(versions)!={'deepmd-kit','tensorflow'} or not all(isinstance(v,str) and 0<len(v)<=80 for v in versions.values()):raise ValueError('Specify the dp launcher hash, exact DeePMD/TensorFlow versions and reviewed models')
    for key,m in models.items():
        if not ID.fullmatch(key) or not isinstance(m,dict) or set(m)!={'path','sha256','type_map'} or not isinstance(m['path'],str) or not Path(m['path']).is_absolute() or Path(m['path']).suffix!='.pb' or not HEX.fullmatch(str(m['sha256'])) or not types_ok(m['type_map']):raise ValueError('List each trusted frozen graph with its absolute .pb path, SHA-256 and ordered type_map')
    public={'program_sha256':d['program_sha256'],'manifest_sha256':hashlib.sha256(raw).hexdigest(),'versions':versions,'models':{k:{'sha256':m['sha256'],'type_map':m['type_map']} for k,m in models.items()}}
    return (public,models) if private else public


def controls(name,mode,c):
    opt={'eps':.05,'maxStep':100,'maxMove':.1,'relaxLattice':True} if mode=='relax' else {}
    if set(c)-{'calculator','mode','jobPrefix','pressure',*opt}-({'nEnsemble','keepProb'} if name=='dp' else set()):raise ValueError('Use the fixed graph and native optimizer options; model paths are not project options')
    opt={k:c.get(k,v) for k,v in opt.items()}
    if opt and (type(opt['maxStep']) is not int or not 0<=opt['maxStep']<=5000 or type(opt['relaxLattice']) is not bool or any(type(opt[k]) not in (float,int) or not math.isfinite(opt[k]) or opt[k]<=0 for k in ('maxMove','eps'))):raise ValueError('Specify a bounded step count, positive force threshold and step length, and boolean relaxLattice')
    n=c.get('nEnsemble',1);p=c.get('keepProb',1.)
    if type(n) is not int or not 1<=n<=32 or type(p) not in (float,int) or p!=1.:raise ValueError('Fixed-graph inference supports only keepProb: 1 and 1–32 repeat evaluations')
    return {'optimization':opt,'repeat_evaluations':n if name=='dp' else 0}


def selection(root,plan):
    if __package__:from .magus_cpu_input import mapping
    else:from magus_cpu_input import mapping
    d=mapping(root/'inputFold'/plan['stage']/'model.yaml',{'model','sha256'})
    if not ID.fullmatch(str(d.get('model',''))) or not HEX.fullmatch(str(d.get('sha256',''))) or not isinstance(d.get('model'),str):raise ValueError('Select a registered model ID and its exact SHA-256')
    return {'model':d['model'],'model_sha256':d['sha256']}


def selected(plan,site):
    m=site.get('models',{}).get(plan['model'])
    if not m or (m['sha256'],m['type_map'])!=(plan['model_sha256'],plan['symbols']):raise ValueError('Project graph hash or symbols order differs from the registered frozen graph')
    return m


@contextmanager
def binding(root,plan,program,records,site):
    from magus_external import digest
    site_now,private=installation(program,True);selected(plan,site)
    if site_now!=site:raise ValueError('DeePMD catalog changed after environment registration')
    graph=Path(private[plan['model']]['path']);expected=root/'inputFold'/plan['stage']/'graph.pb'
    if graph.is_relative_to(root) or os.path.lexists(expected) or graph.stat().st_size>512<<20 or digest(graph)!=plan['model_sha256']:raise ValueError('Use the registered resource graph, not an uploaded or changed model')
    with open(program,'rb') as f:
        if f.readline(4096).rstrip()!=b'#!'+os.fsencode(sys.executable):raise ValueError('Register the dp console script belonging to the selected Python environment')
    # Explicit TensorFlow backend. Never select an alternate device or model on load failure.
    gpu=plan['device']=='cuda';mask=os.environ.get('CUDA_VISIBLE_DEVICES','')
    if gpu and (not mask.isascii() or not mask.isdecimal()) or not gpu and mask:raise ValueError('Use CPU or exactly one scheduler-assigned numeric CUDA mask')
    os.environ['CUDA_VISIBLE_DEVICES']=mask
    import tensorflow as tf
    from deepmd.infer import DeepPot
    if site['versions']!={'deepmd-kit':metadata.version('deepmd-kit'),'tensorflow':tf.__version__} or len(tf.config.get_visible_devices('GPU'))!=int(gpu):raise ValueError('DeePMD/TensorFlow version or visible GPU allocation differs from registration')
    # A standard frozen graph has no sampling operations. Do not reinterpret a legacy dropout graph as deterministic.
    definition=tf.compat.v1.GraphDef();definition.ParseFromString(graph.read_bytes())
    for nodes in [definition.node,*(f.node_def for f in definition.library.function)]:
        if any(re.search('random|multinomial|bernoulli',n.op,re.I) or re.search('(?:^|/)(?:dropout|keep_prob)(?:/|$)',n.name,re.I) for n in nodes):raise ValueError('This operation requires a deterministic frozen graph without dropout or sampling operations')
    del definition
    records.gpu_kernel=None
    if plan['backend']=='dp':
        from magus.calculators import dpmd as plugin
        attr='DeepPotential'
    else:
        from importlib.util import find_spec
        if find_spec('deepmd.tf.calculator') is not None:from deepmd.tf.calculator import DP
        else:from deepmd.calculator import DP
        from magus.calculators import deeppot as plugin
        attr='DP'
    if hasattr(plugin,attr):raise ValueError('Unexpected factory in the pinned DeePMD plugin')
    loads=[];records.repeat_forces=[];records.optim=[];records.latest=None;records.eval_count=0
    class Observed:
        def __init__(self,model):
            self.model=model
            if list(model.get_type_map())!=plan['symbols']:raise ValueError('Actual frozen graph type map differs from MAGUS symbols')
        def __getattr__(self,name):return getattr(self.model,name)
        def eval(self,coords,cells,atom_types,*args,**kwargs):
            import numpy as np
            if plan['backend']=='dp' and (set(kwargs)!={'keep_prob'} or kwargs.pop('keep_prob')!=1.):raise ValueError('Only deterministic frozen-graph inference is supported; dropout cannot be emulated')
            # DeepPot.eval is the standard deterministic TF interface. No dropout or ensemble of different graphs is supplied.
            with gpu_trace(records,gpu and records.gpu_kernel is None):out=self.model.eval(coords,cells,atom_types,*args,**kwargs)
            if gpu and not records.gpu_kernel:raise ValueError('No DeePMD model operation observed on the assigned GPU; CPU placement is not accepted')
            e,f,v=map(np.asarray,out[:3]);ids=np.asarray(atom_types).ravel()
            if not np.issubdtype(ids.dtype,np.integer) or e.size!=1 or f.size!=3*len(ids) or v.size!=9 or not all(np.isfinite(x).all() for x in (e,f,v)):raise ValueError('Expected finite single-frame total energy, atomic forces and virial')
            stride=1+plan['repeat_evaluations'];is_primary=records.eval_count%stride==0;records.eval_count+=1
            if is_primary:
                records.repeat_forces=[];records.latest=(np.array(coords).reshape(-1,3),np.array(cells).reshape(3,3),ids.copy(),float(e.ravel()[0]),f.reshape(-1,3).copy(),v.reshape(3,3).copy())
            else:
                xyz,box,types,*_=records.latest
                if not np.array_equal(np.reshape(coords,(-1,3)),xyz) or not np.array_equal(np.reshape(cells,(3,3)),box) or not np.array_equal(ids,types):raise ValueError('Repeated native evaluation used different coordinates, cell or type IDs')
                records.repeat_forces.append(f.reshape(-1,3).astype(float))
            return out
    def factory(path):
        if loads or Path(path)!=expected or graph.resolve(strict=True)!=graph:raise ValueError('Unexpected native model path or repeated graph construction')
        if plan['backend']=='dp':model=Observed(DeepPot(str(graph)))
        else:
            model=DP(model=str(graph));model.dp=Observed(model.dp)
        loads.append(plan['model_sha256']);return model
    setattr(plugin,attr,factory)
    try:yield
    finally:delattr(plugin,attr)
    if loads!=[plan['model_sha256']] or digest(graph)!=loads[0] or installation(program)!=site:raise ValueError('Frozen graph or resource declaration changed during inference')
    if plan['mode']=='relax':
        from magus_model_relax import histories
        verified=histories(root,plan['stage'],plan['optimization'],plan['pressure_GPa'],records.optim)
        for i,(record,history) in enumerate(zip(records.frames,verified['frames'],strict=True)):
            stem=f'frame-{i:04d}';folder=root/'calcFold'/plan['stage'];record['native_files'].update(records.files(stem,folder,[stem+'.traj',stem+'.log']))
            record['deepmd']['optimization']={k:history[k] for k in ('steps','converged','optimizer_fmax','max_steps','force_threshold_eV_A','filter')}


@contextmanager
def gpu_trace(records,enabled):
    # Observe a real TF session run already requested by the model, not a probe computation.
    if not enabled:
        yield;return
    from tensorflow.compat.v1 import RunMetadata,RunOptions
    from tensorflow.python.client.session import BaseSession
    run=BaseSession.run
    def traced(session,fetches,feed_dict=None,options=None,run_metadata=None):
        if options is not None or run_metadata is not None:raise ValueError('The TensorFlow runtime already owns run metadata; cannot verify GPU placement')
        meta=RunMetadata();result=run(session,fetches,feed_dict,RunOptions(trace_level=RunOptions.FULL_TRACE),meta)
        for device in meta.step_stats.dev_stats:
            if re.fullmatch(r'.*/device:GPU:0(?:/stream:all)?',device.device,re.I):
                for node in device.node_stats:
                    op=node.timeline_label+' '+node.node_name
                    if re.search(r'Descrpt|ProdEnvMat|MatMul|TabulateFusion|ProdForce|ProdVirial',op,re.I):records.gpu_kernel=node.node_name[:240];break
        return result
    BaseSession.run=traced
    try:yield
    finally:BaseSession.run=run


def check_frame(plan,site,row,index):
    selected(plan,site);std=row['repeat_force_std_eV_A'];n=row['evaluations'];o=row.get('optimization');s=row['stress_eV_A3'];gpu=row['gpu_kernel']
    if row['frame']!=index or row['type_map']!=plan['symbols'] or row['model_sha256']!=plan['model_sha256'] or row['device']!=plan['device'] or not (isinstance(gpu,str) and 0<len(gpu)<=240 if plan['device']=='cuda' else gpu is None):raise ValueError('DeePMD frame differs from the selected model, type IDs or device')
    if type(n) is not int or n<=0 or n%(1+plan['repeat_evaluations']) or not (type(std) in (float,int) and math.isfinite(std) and std>=0 if plan['backend']=='dp' else std is None) or len(s)!=6 or not all(math.isfinite(x) for x in (*s,row['enthalpy_eV_atom'])):raise ValueError('Invalid frozen-graph evaluation counts, stress or repeat statistic')
    if row['primary_evaluations']!=n//(1+plan['repeat_evaluations']) or row['repeated_evaluations']!=n-row['primary_evaluations']:raise ValueError('Primary and repeated evaluations are inconsistent')
    if plan['mode']=='relax':
        opts=plan['optimization']
        if not o or o['max_steps']!=opts['maxStep'] or o['force_threshold_eV_A']!=opts['eps'] or not 0<=o['steps']<=o['max_steps'] or not math.isfinite(o['optimizer_fmax']) or (o['optimizer_fmax']<opts['eps'])!=o['converged'] or (o['filter']=='FrechetCellFilter')!=opts['relaxLattice']:raise ValueError('Invalid generalized-force or optimizer termination evidence')
    elif o is not None:raise ValueError('Single points must not report optimization')


def run_frames(calc,frames,original,plan,records):
    import numpy as np
    from ase.units import GPa
    from magus_model_relax import native_batch,same_geometry
    engine=calc.scf_calc if plan['mode']=='scf' else calc.relax_calc
    start=0
    def begin(i):
        nonlocal start
        start=records.eval_count;records.latest=None;records.gpu_kernel=None;engine.reset()
    def endpoint(model,b):
        if model is not engine or engine.atoms is None or not same_geometry(engine.atoms,b) or records.latest is None:raise ValueError('No frozen-graph evaluation for this endpoint')
        xyz,cell,ids,e,f,v=records.latest;cached=engine.atoms;s=-.5*(v+v.T)/cached.get_volume();s=s.flat[[0,4,8,5,2,1]];tot=records.eval_count-start
        if not np.array_equal(ids,[plan['symbols'].index(s) for s in b.get_chemical_symbols()]) or not np.allclose(xyz,cached.positions,rtol=0,atol=1e-9) or not np.allclose(cell,cached.cell,rtol=0,atol=1e-9):raise ValueError('DeePMD type IDs or evaluated geometry differ from this frame')
        h=(e+calc.pressure*GPa*b.get_volume())/len(b)
        if calc.pressure!=plan['pressure_GPa'] or not np.isclose(e,b.info['energy'],rtol=0,atol=1e-7) or not np.allclose(f,b.info['forces'],rtol=0,atol=1e-6) or not np.allclose(s,b.info['stress'],rtol=0,atol=2e-7) or not np.isclose(h,b.info['enthalpy'],rtol=0,atol=1e-6):raise ValueError('Native labels differ from the frozen-graph energy, forces, virial or pressure enthalpy')
        stride=1+plan['repeat_evaluations'];std=None
        if plan['backend']=='dp':
            std=float(engine.results['max_force_std'])
            if engine.type_dict!={s:i for i,s in enumerate(plan['symbols'])} or engine.n_ensemble!=stride-1 or engine.keep_prob!=1 or not math.isfinite(std) or std<0:raise ValueError('Unexpected native DPEnsemble type IDs or repeat statistic')
            if len(records.repeat_forces)!=stride-1 or not np.isclose(std,np.std(records.repeat_forces,axis=0).max(),rtol=1e-9,atol=1e-12):raise ValueError('Native component spread differs from repeated frozen-graph forces')
        if tot<=0 or tot%stride:raise ValueError('Incomplete frozen-graph evaluation sequence')
        i=len(records.frames);row={'frame':i,'device':plan['device'],'gpu_kernel':records.gpu_kernel,'type_map':plan['symbols'],'evaluations':tot,'primary_evaluations':tot//stride,'repeated_evaluations':tot-tot//stride,'model_sha256':plan['model_sha256'],'repeat_force_std_eV_A':std,'stress_eV_A3':s.tolist(),'enthalpy_eV_atom':float(h)}
        path=records.root/f'deepmd-{i:04d}.json';raw={**row,'atom_type_ids':ids.tolist(),'positions_A':xyz.tolist(),'cell_A':cell.tolist(),'energy_eV':e,'forces_eV_A':f.tolist(),'virial_eV':v.tolist()}
        with path.open('x') as stream:json.dump(raw,stream,allow_nan=False)
        records.frames.append({'native_files':records.files(f'frame-{i:04d}',records.root,[path.name]),'deepmd':row})
        b.info['energy']=float(b.info['energy']);b.info['enthalpy']=float(b.info['enthalpy'])
        if std is not None:b.info['max_force_std']=std
    if records.frames:raise ValueError('Expected one independent native batch')
    if plan['mode']=='relax':return native_batch(calc,frames,original,plan['optimization'],records.optim,extra_labels=('max_force_std',),endpoint=endpoint,before_frame=begin)
    out=[]
    for i,a in enumerate(frames):
        begin(i);a.info.pop('max_force_std',None);one=original(calc,[a])
        if len(one)!=1:raise ValueError('Missing DeePMD single point')
        endpoint(engine,one[0]);out.extend(one)
    return out
