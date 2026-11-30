"""Observe native molecular-crystal generation without changing the generator or its structures."""
from collections import Counter
from copy import deepcopy
import json
import re

import numpy as np

if __package__:from . import magus_molecular_pool as molecular_pool
else:import magus_molecular_pool as molecular_pool

BLOCK=r'blocks/[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.xyz'
FIELDS={'molMode','inputMols','dimension','volume_ratio','d_ratio','threshold_mol','distance_matrix','chk_all_distance','need_reset_mol_center','symprec_in_generator','min_lattice','max_lattice'} | molecular_pool.FIELDS
REPORT='molecular-geometry.json'
RADIUS_FACTOR=1.2
TOL=0.003  # Å; tolerance for identifying congruent sets of element-labelled nuclei, not an energy criterion.


def inputs(root,cfg):
    from ase.io import iread
    from magus.parameters import magusParameters
    from magus.generators.random import MoleculeSPGGenerator
    names=cfg.get('inputMols');symbols=cfg.get('symbols')
    if cfg.get('molMode') is not True or cfg.get('structureType','bulk')!='bulk' or cfg.get('formulaType','fix') not in ('fix','var') or cfg.get('dimension',3)!=3 or (root/'seed.vasp').exists() or {'OffspringCreator','HGDectector'}&cfg.keys():raise ValueError('Use a three-dimensional molecular crystal without a host–guest seed')
    if not isinstance(names,list) or not 1<=len(names)<=16 or not all(isinstance(n,str) and re.fullmatch(BLOCK,n) for n in names) or len(set(names))!=len(names):raise ValueError('Bind distinct project XYZ inputs under blocks/ and use those run-relative names in inputMols')
    staged={p.relative_to(root).as_posix() for p in (root/'blocks').glob('*')}
    if staged!=set(names):raise ValueError('Staged block files differ from inputMols')
    for k in ('min_lattice','max_lattice'):
        if k in cfg and (not isinstance(cfg[k],list) or len(cfg[k])!=6 or any(type(x) not in (float,int) or not np.isfinite(x) or (x!=-1 and not (x>0 if i<3 else 0<x<180)) for i,x in enumerate(cfg[k]))):raise ValueError('Use six lattice bounds (three lengths in Å and three angles in degrees; -1 for native defaults)')
    if any(x>0 and y>0 and x>y for x,y in zip(cfg.get('min_lattice',[]),cfg.get('max_lattice',[]))):raise ValueError('Minimum lattice bound exceeds maximum')
    matrix=molecular_pool.formula_matrix(cfg,len(names))
    if not isinstance(symbols,list) or not all(isinstance(s,str) for s in symbols) or len(set(symbols))!=len(symbols):raise ValueError('Specify the element symbols of the supplied molecular blocks')
    refs=[]
    for name in names:
        path=root/name
        if path.resolve(strict=True)!=path or not path.is_file() or path.stat().st_size>1024*1024:raise ValueError('Use a regular single-molecule XYZ file up to 1 MiB')
        it=iread(path,index=':',format='extxyz');a=next(it,None)
        if a is None or next(it,None) is not None or a.pbc.any() or a.constraints or not 1<=len(a)<=256 or not np.isfinite(a.positions).all():raise ValueError('Supply exactly one finite nonperiodic, unconstrained building block per XYZ')
        refs.append(a)
    if {s for a in refs for s in a.get_chemical_symbols()}!=set(symbols):raise ValueError('Configured symbols differ from the molecular block elements')
    p=root/'formula-pool.txt';sizes=[sum(k*len(a) for k,a in zip(row,refs)) for row in matrix];molecular_pool.preflight(cfg,matrix,sizes,p.exists())
    local=deepcopy(cfg);local['inputMols']=[str(root/n) for n in names];gen=magusParameters(local,formula_pool=str(p) if p.exists() else None).RandomGenerator
    if type(gen) is not MoleculeSPGGenerator or gen.dimension!=3 or not gen.spacegroup or gen.mol_n_atoms!=[len(a) for a in refs]:raise ValueError('Native molecular generator or input blocks differ from the reviewed settings')
    if not len(gen.formula_pool):raise ValueError('No molecular formula units satisfy the configured bounds')
    return gen,refs


def components(a):
    """Infer connectivity, lifting periodic bonds to Cartesian coordinates; a cycle with nonzero lattice sum is not a molecule."""
    from ase.data import covalent_radii
    from ase.neighborlist import neighbor_list
    i,j,s=neighbor_list('ijS',a,RADIUS_FACTOR*covalent_radii[a.numbers]);adj=[[] for _ in a]
    for start,end,shift in zip(i,j,s):adj[start].append((int(end),shift))
    offsets={};groups=[]
    for k in range(len(a)):
        if k in offsets:continue
        offsets[k]=np.zeros(3,dtype=int);queue=[k];ids=[]
        while queue:
            u=queue.pop();ids.append(u)
            for v,shift in adj[u]:
                proposed=offsets[u]+shift
                if v in offsets:
                    if not np.array_equal(offsets[v],proposed):return None
                else:offsets[v]=proposed;queue.append(v)
        ids.sort();cart=a.positions[ids]+np.array([offsets[i] for i in ids])@a.cell.array;groups.append((ids,cart))
    return groups


def reference_graph(numbers,positions):
    import networkx as nx
    from scipy.spatial.distance import pdist,squareform
    g=nx.Graph();g.add_nodes_from((i,{'Z':int(z)}) for i,z in enumerate(numbers));d=squareform(pdist(positions))
    g.add_edges_from((i,j,{'d':float(d[i,j])}) for i in range(len(numbers)) for j in range(i));return g


def identify(a,refs,graphs,expected):
    from networkx.algorithms.isomorphism import GraphMatcher
    parts=components(a);observed=[0]*len(refs);matched=[];groups=[];reason=None
    if parts is None:reason='periodic-bond-network'
    else:
        for ids,cart in parts:
            hits=[];src=reference_graph(a.numbers[ids],cart);counts=Counter(a.numbers[ids])
            for k,(ref,target) in enumerate(zip(refs,graphs)):
                if counts!=Counter(ref.numbers):continue
                matcher=GraphMatcher(src,target,node_match=lambda l,r:l['Z']==r['Z'],edge_match=lambda l,r:abs(l['d']-r['d'])<=TOL)
                if not matcher.is_isomorphic():continue
                m=matcher.mapping;deviation=max((abs(d['d']-target[m[u]][m[v]]['d']) for u,v,d in src.edges(data=True)),default=0.0);hits.append((k,deviation))
            if len(hits)!=1:reason='ambiguous-template' if hits else 'unmatched-component';break
            k,err=hits[0];observed[k]+=1;matched.append(err);groups.append(ids)
        if reason is None and expected is not None and observed!=expected:reason='block-count-mismatch'
    if reason:return {'verified':False,'reason':reason,'counts':None,'max_pair_error_A':None,'closest_distinct_block_A':None}
    # Shortest atom distance between two distinct components in the cell, including their periodic images.
    # Explicitly excludes distances to images of the same component, so a single component has no such distance.
    group_id=np.empty(len(a),int)
    for index,ids in enumerate(groups):group_id[ids]=index
    ii,jj=np.triu_indices(len(a),1);diff=group_id[ii]!=group_id[jj];distance=None
    if diff.any():
        from ase.geometry import find_mic
        distance=float(np.min(find_mic(a.positions[ii[diff]]-a.positions[jj[diff]],a.cell,a.pbc)[1]))
    return {'verified':True,'counts':observed,'max_pair_error_A':max(matched,default=0.),'closest_distinct_block_A':distance}


def observe(root,cfg):
    import spglib
    from ase.io.trajectory import Trajectory
    if __package__:from .magus_cpu_output import identity,publish
    else:from magus_cpu_output import identity,publish
    gen,refs=inputs(root,cfg);names=cfg['inputMols'];pool='formula-pool.txt' if (root/'formula-pool.txt').exists() else 'formula_pool';pool_rows=gen.load_formula_pool(str(root/pool));variable=gen.formula_type=='var';graphs=[reference_graph(a.numbers,a.positions) for a in refs];rows=[]
    if pool=='formula_pool' and not np.array_equal(pool_rows,gen.formula_pool):raise ValueError('Returned default molecular pool differs from native generation constraints')
    index=molecular_pool.PoolIndex(gen,refs,pool_rows);frequency=Counter()
    files={n:identity(root/n,root) for n in [*names,'gen.traj','log.txt','config.yaml',pool]}
    with Trajectory(root/'gen.traj') as frames:
        for i,a in enumerate(frames):
            if not a.pbc.all():raise ValueError('Expected a three-dimensional molecular crystal')
            candidates=index.candidates(a);expected=list(next(iter(candidates))) if len(candidates)==1 else None
            geometry=identify(a,refs,graphs,None if variable else expected);match=index.match(candidates,geometry);units=match['unit_counts'];expected=match['expected_counts']
            if geometry['verified']:frequency[tuple(geometry['counts'])]+=1
            ds=spglib.get_symmetry_dataset((a.cell.array,a.get_scaled_positions(),a.numbers),symprec=.001)
            composition=match if variable else {'formula_units':units[0],'expected_counts':expected}
            rows.append({'frame':i,'formula':a.get_chemical_formula(),**composition,'volume_A3':a.get_volume(),'spacegroup':int(ds.number) if ds else None,'symbol':ds.international if ds else None,'attempts':int(a.info['generate_attempts']),'fallback':bool(a.info['generate_success_fallback']),**geometry})
    q={'mode':'bulk-molecular-generate','generator':type(gen).__name__,'blocks':[{'name':n,'formula':a.get_chemical_formula(),'atoms':len(a),'sha256':files[n]['sha256']} for n,a in zip(names,refs)],'requested_groups':list(map(int,gen.spacegroup)),'pair_tolerance_A':TOL,'covalent_radius_factor':RADIUS_FACTOR,'symprec_A':.001,'pool':pool,'files':files,'frames':rows}
    if variable:q.update(formula_type='var',formula_matrix=index.formula.tolist(),pool_size=len(pool_rows),observed_compositions=[{'counts':list(k),'frames':n} for k,n in sorted(frequency.items())])
    publish(root/REPORT,json.dumps(q,sort_keys=True,allow_nan=False).encode());return q
