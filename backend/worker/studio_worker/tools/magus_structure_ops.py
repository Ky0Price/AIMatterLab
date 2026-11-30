"""Typed filenames and options for the pinned native bulk mutation and slab slicing commands."""
import math
if __package__:from . import magus_analysis as analysis
else:import magus_analysis as analysis

# sym and shell appear in argparse but have no registered bulk implementation at the pin.
OPERATORS = ('cutandsplice','replaceball','soft','perm','lattice','ripple','slip','rotate','rattle','formula',
             'chainslide','chainorder','guestperiod','guestmodulation')
PORTS = {'mutate': {'config': ('config.yaml','yaml'), 'structures': ('structures.traj','ase-traj')},
         'tool': {'slab': ('Ref/inputslab.vasp','ase-readable')}}
SLAB_INPUTS = {'config': ('input.yaml','yaml'), 'layers': ('Ref/layerslices.traj','ase-traj'), 'reference': ('Ref/refslab.traj','ase-traj')}
OUTPUT = {'mutate': 'offspring.traj', 'tool': 'Ref/layerslices.traj'}


def options(command, params):
    if not isinstance(params,dict):raise ValueError('Use structured MAGUS options')
    if command=='mutate' and set(params)=={'operators','number'}:
        ops=params['operators'];ops=ops.split(',') if isinstance(ops,str) else ops
        if not isinstance(ops,list) or not 1<=len(ops)<=len(OPERATORS) or not all(isinstance(op,str) and op in OPERATORS for op in ops) or len(set(ops))!=len(ops):
            raise ValueError('Select distinct registered MAGUS bulk operators')
        number=params['number']
        if type(number) is not int or not 1<=number<=1000:raise ValueError('Request 1 to 1000 child structures')
        return {'operators':ops,'number':number}
    if command=='tool' and params.get('mode')==analysis.MODE:return analysis.options(params)
    if command=='tool' and params in ({'mode':'mine-substrate'},{'mode':'getslab'}):return dict(params)
    if command=='tool' and set(params)=={'mode','slices'} and params['mode']=='inputslab':
        cuts=params['slices']
        if isinstance(cuts,str):cuts=[float(s) for s in cuts.split(',')]
        if (not isinstance(cuts,list) or len(cuts) not in (3,4) or not all(type(v) in (int,float) and math.isfinite(v) and 0<=v<=1 for v in cuts)
                or any(b<=a for a,b in zip(cuts,cuts[1:]))):raise ValueError('Select three or four increasing fractional z boundaries in [0,1]')
        return {'mode':'inputslab','slices':cuts}
    raise ValueError('Invalid options for the selected MAGUS structure operation')


def argv(command,params,inputs):
    p=options(command,params)
    if p.get('mode')==analysis.MODE:return analysis.argv(p,inputs)
    if p.get('mode')=='getslab':
        if set(inputs)!={name for name,_ in SLAB_INPUTS.values()}:raise ValueError('Bind the surface config, layers and reference slab')
        return ['tool','--getslab','--filename','Ref/layerslices.traj','--slabfile','slab.vasp']
    mine=command=='tool' and p['mode']=='mine-substrate'
    expected={'Ref/layerslices.traj'} if mine else {name for name,_ in PORTS[command].values()}
    if set(inputs)!=expected:raise ValueError('Supply the selected structure operation’s exact input files')
    if mine:return ['tool','--mine-substrate','--filename','Ref/layerslices.traj']
    if command=='mutate':
        return ['mutate','-i','config.yaml','-s','structures.traj','-o',OUTPUT[command],'-n',str(p['number']),*['--'+op for op in p['operators']]]
    return ['tool','--inputslab','--filename',PORTS[command]['slab'][0],'--sliceslab',*map(str,p['slices'])]


def inspect_input(command,params,root):
    from ase.io import read
    import numpy as np
    if __package__:
        from .magus_cpu_input import GENERATION,POPULATION,mapping
        from .magus_cpu_output import inspect_trajectory
    else:
        from magus_cpu_input import GENERATION,POPULATION,mapping
        from magus_cpu_output import inspect_trajectory
    p=options(command,params)
    if p.get('mode')==analysis.MODE:return analysis.inspect(root,p)
    if p.get('mode')=='getslab':
        if __package__:from .magus_getslab import inputs
        else:from magus_getslab import inputs
        return inputs(root)
    if p.get('mode')=='mine-substrate':
        if __package__:from .magus_substrate import inspect_layers
        else:from magus_substrate import inspect_layers
        source,_=inspect_layers(root)
        return {'status':'passed','input_layer':source}
    if command=='tool':
        slab=read(root/PORTS[command]['slab'][0],format='vasp')
        if not 0<len(slab)<=256 or slab.cell.rank!=3 or not np.isfinite(slab.cell).all() or not np.isfinite(slab.positions).all():raise ValueError('Supply a finite slab structure')
        slab.wrap();z=slab.get_scaled_positions()[:,2];counts=[int(np.sum((z>a)&(z<=b))) for a,b in zip(p['slices'],p['slices'][1:])]
        if min(counts)<1:raise ValueError('An empty slab slice would be produced: native intervals are (lower, upper]')
        return {'status':'passed','input_atoms':len(slab),'layer_atom_counts':counts}
    if __package__:from . import magus_search_operators as genetic
    else:import magus_search_operators as genetic
    from magus.host_guest_config import HG_OPERATORS
    cfg=mapping(root/'config.yaml',GENERATION|POPULATION|{'minNAtoms','maxNAtoms','OffspringCreator','HGDectector','distanceMatrix','addSym','molDetector','check_mol_info','history_punish','allow_self_cross','k','n_cluster'})
    if cfg.get('structureType','bulk')!='bulk' or any(type(cfg[k]) is not int or not 1<=cfg[k]<=256 for k in ('minNAtoms','maxNAtoms','min_n_atoms','max_n_atoms') if k in cfg):raise ValueError('Select a bounded bulk mutation configuration')
    reviewed=genetic.review(cfg);names=p['operators'];declared=cfg.get('OffspringCreator',{})
    if set(names)-set(reviewed['registry'].values()):raise ValueError('Requested mutation is not registered in the selected MAGUS')
    if 'rotate' in names and not reviewed['molecule_detector']:raise ValueError('The selected rotate mutation needs a molecular detector')
    if set(names)&set(HG_OPERATORS) and not reviewed['hg_detector']:raise ValueError('Enable host–guest recognition before selecting a host–guest operation')
    if 'guestperiod' in names and not declared.get('guestperiod',{}).get('ratios'):raise ValueError('Provide the host and guest repeat ratios')
    frames=inspect_trajectory(root/'structures.traj',root)
    # mutate overwrites the GA weights after initialization, unlike search.
    return {'status':'passed','seed_frames':frames,'equal_weights':{n:1/len(names) for n in names},**p}


def inspect_output(command,params,root):
    from ase.io.trajectory import Trajectory
    if __package__:
        from .magus_cpu_output import identity,inspect_trajectory
    else:
        from magus_cpu_output import identity,inspect_trajectory
    p=options(command,params)
    if p.get('mode')==analysis.MODE:return analysis.observe(root,p)
    if p.get('mode')=='getslab':
        if __package__:from .magus_getslab import observe
        else:from magus_getslab import observe
        return observe(root)
    if p.get('mode')=='mine-substrate':
        if __package__:from .magus_substrate import observe
        else:from magus_substrate import observe
        return observe(root)
    name=OUTPUT[command];path=root/name
    count=inspect_trajectory(path,root);consumed={}
    if command=='tool':
        before=inspect_input(command,p,root)
        with Trajectory(path) as frames:counts=[len(frame) for frame in frames]
        if before['layer_atom_counts']!=counts:raise ValueError('Native layer counts differ from the selected slice boundaries')
        detail={'mode':'inputslab','slices':p['slices'],'layer_atom_counts':counts,'excluded_atoms':before['input_atoms']-sum(counts)}
    else:
        seed=root/'structures.traj';consumed['structures']={**identity(seed,root),'frames':inspect_trajectory(seed,root)}
        if count!=p['number']:raise ValueError(f"MAGUS produced {count} of {p['number']} requested offspring")
        detail=p
    return {'status':'passed','path':name,'frames':count,'artifacts':{name:{**identity(path,root),'frames':count}},
            'consumed':consumed,'structure_operation':detail,'scope':'Native geometry only; no energy or force calculation','scientific_status':'not_run'}
