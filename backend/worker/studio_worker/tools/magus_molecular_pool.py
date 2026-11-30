"""Convert native formula-unit vectors to block and element counts; keep non-unique decompositions explicit."""
from collections import Counter, defaultdict

import numpy as np

FIELDS={'min_n_formula','max_n_formula','full_ele'}


def formula_matrix(cfg, width):
    variable=cfg.get('formulaType','fix')=='var'
    rows=cfg.get('formula') if variable else [cfg.get('formula')]
    if not isinstance(rows,list) or not rows or any(not isinstance(row,list) or len(row)!=width or any(type(v) is not int or not 0<=v<=256 for v in row) or not any(row) for row in rows):
        raise ValueError('Use nonnegative integer counts in each formula unit, one column per inputMols block and at least one molecule per unit')
    if not variable and any(v==0 for v in rows[0]):raise ValueError('Supply positive block counts for the fixed molecular formula')
    return rows


def preflight(cfg,rows,sizes,explicit):
    lo,hi=cfg.get('min_n_atoms'),cfg.get('max_n_atoms')
    if type(lo) is not int or type(hi) is not int or not 1<=lo<=hi<=256:raise ValueError('Use ordered atom bounds between 1 and 256')
    full=cfg.get('full_ele',True)
    if type(full) is not bool:raise ValueError('full_ele must be a boolean')
    bounds=[]
    for key in ('min_n_formula','max_n_formula'):
        b=cfg.get(key)
        if b is not None and (not isinstance(b,list) or len(b)!=len(rows) or any(type(n) is not int or not 0<=n<=256 for n in b)):raise ValueError(key+' must specify one nonnegative count per formula unit')
        bounds.append(b)
    minimum,maximum=bounds;ways=1
    for k,size in enumerate(sizes):
        low=max(int(full),minimum[k] if minimum else 0);high=min(hi//size,maximum[k] if maximum else hi//size)
        if low>high:raise ValueError('Empty range for molecular formula unit '+str(k+1))
        ways*=high-low+1
    if not explicit and ways>100000:raise ValueError('The default molecular pool would enumerate more than 100000 combinations; bind an explicit formula-pool.txt')


class PoolIndex:
    def __init__(self,gen,refs,rows):
        self.formula=np.asarray(gen.formula,dtype=int);self.symbols=list(gen.symbols);self.rows=np.asarray(rows,dtype=int)
        block_atoms=np.asarray([[a.symbols.count(s) for s in self.symbols] for a in refs],dtype=int)
        self.groups=defaultdict(lambda:defaultdict(list))
        for row_id,(blocks,atoms) in enumerate(zip(self.rows@self.formula,self.rows@self.formula@block_atoms),1):
            self.groups[tuple(atoms)][tuple(int(v) for v in blocks)].append(row_id)

    def candidates(self,atoms):
        element_counts=Counter(atoms.get_chemical_symbols());groups=self.groups.get(tuple(element_counts[s] for s in self.symbols))
        if not groups or set(element_counts)-set(self.symbols):raise ValueError('Generated element counts are outside the reviewed molecular formula pool')
        return groups

    def match(self,candidates,identified):
        # Equal atomic composition need not imply equal molecular composition. Only use geometry if it was identified.
        observed=identified['counts'] if identified['verified'] else None
        if observed is not None and tuple(observed) not in candidates:raise ValueError('Identified molecular composition is not in the reviewed pool')
        expected=observed if observed is not None else list(next(iter(candidates))) if len(candidates)==1 else None
        row_ids=candidates[tuple(expected)] if expected is not None else sorted(i for rows in candidates.values() for i in rows)
        distinct={tuple(int(v) for v in self.rows[i-1]) for i in row_ids}
        return {'expected_counts':expected,'unit_counts':list(next(iter(distinct))) if len(distinct)==1 else None,'compatible_pool_rows':len(row_ids),'compatible_unit_vectors':len(distinct),'pool_rows_preview':row_ids[:8]}
