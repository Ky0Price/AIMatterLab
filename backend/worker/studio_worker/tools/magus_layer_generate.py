"""Inspect atomic layer generation at the pinned MAGUS interface, in the selected project environment."""
import json
import math

import numpy as np

REPORT = 'layer-geometry.json'
FIELDS = {'dimension', 'spg_type', 'min_thickness', 'max_thickness', 'vacuum_thickness',
          'thickness_tolerance', 'volume_ratio', 'd_ratio'}


def inputs(root, cfg):
    from magus.generators.random import LayerSPGGenerator
    from magus.parameters import magusParameters
    if cfg.get('structureType') != 'layer' or cfg.get('dimension', 2) != 2 or (root/'seed.vasp').exists():
        raise ValueError('Use atomic layer generation in two dimensions, without a bulk host–guest seed')
    family = cfg.get('spg_type', 'layer')
    if family not in ('plane', 'layer'):
        raise ValueError('spg_type must be plane or layer')
    for key in ('min_thickness', 'max_thickness', 'vacuum_thickness', 'thickness_tolerance'):
        value = cfg.get(key, {'vacuum_thickness':10, 'thickness_tolerance':0}.get(key))
        if type(value) not in (float, int) or not math.isfinite(value) or (value < 0 if key == 'thickness_tolerance' else value <= 0):
            raise ValueError('Invalid layer length (Å): '+key)
    if cfg['max_thickness'] < cfg['min_thickness']:
        raise ValueError('max_thickness must not be smaller than min_thickness')
    # The pin initializes probabilities before filtering incompatible numbers; mixed ranges cannot be sampled.
    if 'spacegroup' not in cfg:
        raise ValueError('Specify group numbers for the selected plane (1–17) or layer (1–80) family')
    raw=cfg['spacegroup'] if isinstance(cfg['spacegroup'],list) else [cfg['spacegroup']];maximum=17 if family=='plane' else 80
    import re
    for item in raw:
        if type(item) is int and 1<=item<=maximum:continue
        if isinstance(item,str) and re.fullmatch(r'\d+-\d+',item):
            lo,hi=map(int,item.split('-'))
            if 1<=lo<hi<=maximum:continue
        raise ValueError(f'Use only group numbers from 1 to {maximum} for spg_type: {family}')
    pool=root/'formula-pool.txt';params=magusParameters(dict(cfg),formula_pool=str(pool) if pool.exists() else None);gen=params.RandomGenerator
    if type(gen) is not LayerSPGGenerator or not len(gen.spacegroup) or len(gen.spacegroup)!=len(gen.spg_probabilities):
        raise ValueError('Native generator did not resolve to the reviewed group family')
    if gen.choice != (0 if family=='plane' else 1) or not np.isclose(gen.vacuum_thickness,cfg.get('vacuum_thickness',10)):
        raise ValueError('Native layer options do not match the reviewed input')
    return {'generator':type(gen).__name__, 'group_family':family, 'group_numbers':list(map(int,gen.spacegroup)),
            'cell_height_setting_A':float(gen.vacuum_thickness), 'symbols':list(gen.symbols)},gen


def geometry(a):
    # The native c axis is aperiodic: an internal void must never be reclassified as external vacuum.
    u,v,w=a.cell.array;normal=np.cross(u,v);area=np.linalg.norm(normal);h=abs(np.dot(normal,w))/area
    if not math.isfinite(h) or h<=0:raise ValueError('Invalid layer cell')
    z=a.positions@(normal/area);span=float(np.ptp(z))
    # A negative separation indicates overlap on hypothetical stacking, not a positive vacuum width.
    return float(area),float(h),span,float(h-span)


def observe(root,cfg):
    import spglib
    from ase.io.trajectory import Trajectory
    if __package__:from .magus_cpu_output import identity,publish
    else:from magus_cpu_output import identity,publish
    opts,gen=inputs(root,cfg);pool_name='formula-pool.txt' if (root/'formula-pool.txt').exists() else 'formula_pool'
    files={k:identity(root/k,root) for k in (pool_name,'config.yaml','gen.traj','log.txt')};pool=gen.load_formula_pool(str(root/pool_name));allowed=set(map(tuple,pool @ np.asarray(gen.formula)));rows=[];tol=1e-3
    with Trajectory(root/'gen.traj') as traj:
        for i,a in enumerate(traj):
            counts=tuple(a.symbols.count(k) for k in gen.symbols);area,h,t,gap=geometry(a)
            if counts not in allowed or sum(counts)!=len(a) or not np.array_equal(a.pbc,[True,True,False]) or not math.isclose(h,opts['cell_height_setting_A'],abs_tol=1e-6):
                raise ValueError('Output composition, periodicity or cell height differs from the native layer configuration')
            # Use the layer group (c aperiodic), not the space group of a periodically repeated stack.
            data=spglib.get_symmetry_layerdataset((a.cell.array,a.get_scaled_positions(),a.numbers),aperiodic_dir=2,symprec=tol)
            rows.append({'frame':i,'formula':a.get_chemical_formula(),'atoms':len(a),'area_A2':area,'height_A':h,'thickness_A':t,'gap_A':gap,
                         'detected_layer_group':None if data is None else int(data.number),'symbol':None if data is None else data.international,
                         'attempts':int(a.info['generate_attempts']),'fallback':bool(a.info['generate_success_fallback'])})
    report={**opts,'mode':'atomic-layer-generate','pool':pool_name,'files':files,'symprec_A':tol,'spglib':spglib.__version__,'frames':rows}
    publish(root/REPORT,json.dumps(report,sort_keys=True,allow_nan=False).encode());return report
