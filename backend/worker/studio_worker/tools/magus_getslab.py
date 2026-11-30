"""Inspect the inputs and native VASP output of MAGUS surface slab assembly."""
import math
import re

if __package__:
    from .magus_cpu_input import mapping, GENERATION, POPULATION
    from .magus_cpu_output import identity, inspect_trajectory
else:
    from magus_cpu_input import mapping, GENERATION, POPULATION
    from magus_cpu_output import identity, inspect_trajectory


def check_formula_budget(cfg):
    # SurfaceGenerator eagerly expands formula ranges and their Cartesian product, even in getslab.
    def length(values):
        if not isinstance(values,list):raise ValueError('Use a list of native surface formula counts')
        n=0
        for v in values:
            if type(v) is int:n+=1
            elif isinstance(v,str) and re.fullmatch(r'-?\d{1,6}(?:~-?\d{1,6})?',v):
                ends=list(map(int,v.split('~')));n+=max(0,ends[-1]-ends[0]+1)
            else:raise ValueError('Use integer counts or bounded MAGUS formula ranges')
        if n>4096:raise ValueError('Surface formula range exceeds the assembly budget')
        return n
    mods=cfg.get('modification',{});sizes={}
    if not isinstance(mods,dict) or set(mods)-{'adsorb','clean','defect'}:raise ValueError('Use MAGUS surface modification groups')
    for group in mods.values():
        if not isinstance(group,dict):raise ValueError('Map each modified element to counts')
        for symbol,values in group.items():sizes[symbol]=sizes.get(symbol,0)+length(values)
    groups=cfg.get('rcs_formula') or [];extents=[cfg.get(k,[1]) for k in ('rcs_x','rcs_y')]
    if not isinstance(groups,list) or any(not isinstance(v,list) or not v or any(type(i) is not int or not 1<=i<=256 for i in v) for v in extents):raise ValueError('Select bounded native reconstruction sizes')
    product=max(math.prod(map(length,groups)),math.prod(max(1,n) for n in sizes.values()))
    if product*math.prod(map(len,extents))>32768:raise ValueError('Native surface formula pool exceeds the assembly budget')
    formulas=cfg.get('formula',[]);formulas=[formulas] if cfg.get('formulaType','fix')=='fix' else formulas
    if not isinstance(formulas,list) or any(not isinstance(row,list) or any(type(n) is not int or n<0 for n in row) or sum(row)>256 for row in formulas):raise ValueError('Native formula units exceed the inspected atom budget')


def inputs(root):
    from ase.io.trajectory import Trajectory
    # Check the comparator import here, before a native calculation is submitted locally.
    try:from magus.reconstruct.rcs_interface import rcs_interface
    except ImportError as exc:raise ValueError('MAGUS surface dependencies unavailable in the selected environment: '+str(exc)) from exc
    names=('input.yaml','Ref/layerslices.traj','Ref/refslab.traj')
    bound={name:identity(root/name,root) for name in names}
    cfg=mapping(root/names[0], GENERATION|POPULATION|{'vacuum_thickness','spg_type','rcs_x','rcs_y','d_ratio','randwalk_ratio','add_sym','Comparator','slabinfo','modification','rcs_formula','MainCalculator','buffer','fixbulk'})
    if cfg.get('structureType')!='surface':raise ValueError('Select a MAGUS surface configuration')
    check_formula_budget(cfg)
    geom=cfg.get('slabinfo',{});bulk=geom.get('bulk_file') if isinstance(geom,dict) else None
    if not isinstance(geom,dict) or bulk is not None and (not isinstance(bulk,str) or not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_.-]*',bulk)):
        raise ValueError('Use bound Ref trajectories; an external bulk path is not part of this job')
    # The native surface constructor can instantiate a comparator. Do not accept model paths/plugins here.
    comp=cfg.get('Comparator',{})
    if (not isinstance(comp,dict) or set(comp)-{'comparator_list','connect'} or comp.get('connect','or') not in ('and','or') or
            not isinstance(comp.get('comparator_list',[]),list) or any(c not in ('naive','zurek') for c in comp.get('comparator_list',[]))):
        raise ValueError('Select native naive/zurek geometry comparators without external inputs')
    vac=cfg.get('vacuum_thickness',10);buffer=cfg.get('buffer',True)
    if type(vac) not in (int,float) or not math.isfinite(vac) or vac<0 or type(buffer) is not bool:raise ValueError('Set a finite nonnegative vacuum thickness and a boolean buffer flag')
    layers=root/names[1];count=inspect_trajectory(layers,root);ref=inspect_trajectory(root/names[2],root)
    if count!=2+buffer:raise ValueError('Select two frames without a buffer or three with a buffer')
    with Trajectory(layers) as traj:
        counts=[len(a) for a in traj];size=traj[-1].info.get('size',[1,1]);top_only='n_top' in traj[-1].info
        if not isinstance(size,(list,tuple)) or len(size)!=2 or any(type(v) is not int or v<1 for v in size) or max(counts)*math.prod(size)>256:raise ValueError('Surface repeat exceeds the inspected atom budget')
    expected=counts[-1] if top_only else sum(counts)
    if expected>256:raise ValueError('Assembled slab exceeds the 256-atom preview budget')
    bound[names[1]]['frames']=count;bound[names[2]]['frames']=ref
    return {'status':'passed','inputs':{port:{'name':name,**bound[name]} for port,name in zip(('config','layers','reference'),names)},'layer_atoms':counts,'expected_atoms':expected,'vacuum_A':vac}


def observe(root):
    import numpy as np
    from ase.io import read
    checked=inputs(root);name='slab.vasp';path=root/name;artifact=identity(path,root);a=read(path,format='vasp')
    if len(a)!=checked['expected_atoms'] or a.cell.rank!=3 or not np.isfinite(a.positions).all() or not np.isfinite(a.cell).all():raise ValueError('Native slab has inconsistent geometry or atom count')
    detail={'mode':'getslab','layer_atoms':checked['layer_atoms'],'vacuum_A':checked['vacuum_A'],'n_atoms':len(a),'formula':a.get_chemical_formula(),'cell_A':a.cell.tolist()}
    return {'status':'passed','path':name,'frames':1,'artifacts':{name:{**artifact,'frames':1}},'consumed':checked['inputs'],'structure_operation':detail,'scope':'Native assembled VASP geometry including selective dynamics; no energy or forces','scientific_status':'not_run'}
