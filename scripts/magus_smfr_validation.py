"""Independent structure/label audit for the small SMFR acceptance system (8 atoms)."""
from collections import Counter
from pathlib import Path
import json
import numpy as np
from ase.io import read
from ase.neighborlist import neighbor_list
from scipy.spatial.distance import cdist


def copies(frame, fragment, tolerance=2e-5):
    """Enumerate sets of atom indices that reproduce one fragment, including periodic images."""
    dist=cdist(fragment.positions,fragment.positions);sources,targets,vectors=neighbor_list('ijD',frame,float(dist.max())+tolerance)
    def extend(items,positions,i):
        if i==len(fragment):yield frozenset(items);return
        mask=(sources==items[0])&(frame.numbers[targets]==fragment.numbers[i]);possibilities=np.flatnonzero(mask)
        for k in possibilities:
            j=targets[k];v=vectors[k]
            if j in items or not np.allclose(np.linalg.norm(np.asarray(positions)-v,axis=1),dist[i,:i],atol=tolerance,rtol=0):continue
            yield from extend([*items,j],[*positions,v],i+1)
    return set(s for first in np.flatnonzero(frame.numbers==fragment.numbers[0]) for s in extend([first],[np.zeros(3)],1))


def disjoint(groups,used=frozenset()):
    if not groups:return True
    return any(disjoint(groups[1:],used|v) for v in groups[0] if not used&v)


def science(root, model=None):
    from ase.calculators.emt import EMT
    from spglib import get_symmetry_dataset
    import yaml
    if model:
        from pynep.calculate import NEP
        calc=NEP(str(model))
    else:calc=EMT()
    report=json.loads((root/'smfr-results.json').read_bytes());rows=[];observed=Counter()
    for row in report['generations']:
        g=row['generation'];initial=read(root/f'results/init{g}.traj',':');raw=read(root/f'results/raw{g}.traj',':');selected=read(root/f'results/gen{g}.traj',':');assert len(raw)==len(initial) and len(initial)>0
        errors=[]
        for a in raw+selected:
            assert len(a)==8;e,f=a.info['energy'],a.info['forces'];a.calc=calc;errors.append([abs(a.get_potential_energy()-e),float(np.max(np.abs(a.get_forces()-f)))])
        de,df=np.max(errors,axis=0);assert de<1e-6 and df<1e-5
        by_id={a.info['identity']:a for a in initial}
        def spg(a):return int(get_symmetry_dataset((a.cell,a.get_scaled_positions(),a.numbers),symprec=.1)['number'])
        for a in raw:
            if a.info['origin']=='random':observed[(spg(by_id[a.info['identity']]),spg(a))]+=1
        tracker=yaml.safe_load((root/f'results/smfr-tracker{g}.yaml').read_bytes());counts=Counter((int(start),int(end)) for start,entries in tracker['analyzer'].items() for end,_ in entries);assert counts==observed,(counts,observed)
        prior=read(root/f'results/smfr-pool{g-1}.xyz',':') if g>1 else [];matches=0;multi=0
        for c in row['candidates']:
            a=initial[c['frame']];assert a.info['identity']==c['identity'] and a.info['origin']=='random';groups=[]
            if prior:
                assert len(prior)==len(c['counts']);assert sum(n*len(f) for n,f in zip(c['counts'],prior))==len(a)
                for n,f in zip(c['counts'],prior):
                    if n and len(f)>1:groups+=[copies(a,f)]*n;multi+=n
            if groups:
                assert disjoint(groups),(c,groups);matches+=1
        assert matches==row['fragment_frames'];rows.append({'generation':g,'initial':len(initial),'raw':len(raw),'selected':len(selected),'random':row['random_frames'],'geometry_verified_candidates':matches,'disjoint_fragment_copies':multi,'max_energy_error_eV':float(de),'max_force_error_eV_A':float(df),'mined_groups':len(row['mined_weights'])})
    assert rows[-1]['geometry_verified_candidates']>0 and rows[-1]['mined_groups']>0,rows
    assert report['generations'][0]['probabilities']!=report['generations'][-1]['probabilities'],'Miner did not alter generation weights in this acceptance'
    return {'numerics':rows,'smfr':report}
