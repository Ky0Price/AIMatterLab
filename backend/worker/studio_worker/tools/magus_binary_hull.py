"""Observe the pinned EhullFitness calls. Never change the candidate pool, rank, or selected structures."""
import json
import math
from pathlib import Path
import sys
from bisect import bisect_left

REPORT='binary-hull.json'
FIELDS={'ele_size','full_ele','rand_ratio','Fitness'}
TOL=1e-7


def inputs(cfg):
    from ase.data import atomic_numbers
    from ase.calculators.emt import parameters as emt_elements
    symbols=cfg.get('symbols');calc=cfg.get('MainCalculator',{})
    if (cfg.get('formulaType')!='var' or cfg.get('structureType','bulk')!='bulk' or not isinstance(symbols,list) or len(symbols)!=2 or
            any(not isinstance(s,str) or s not in atomic_numbers for s in symbols) or len(set(symbols))!=2 or cfg.get('formula')!=[[1,0],[0,1]] or cfg.get('Fitness',['Ehull'])!=['Ehull']):
        raise ValueError('Binary hull requires two element symbols, elemental formula units [[1,0],[0,1]], formulaType: var and Ehull fitness')
    if not isinstance(calc,dict) or calc.get('calculator')!='emt' or calc.get('mode')!='serial' or calc.get('relaxLattice') is not False or set(symbols)-set(emt_elements):
        raise ValueError('Use a single fixed-cell serial EMT stage covering both elements for this binary search')
    if type(cfg.get('full_ele',True)) is not bool or type(cfg.get('ele_size',0)) is not int or not 0<=cfg.get('ele_size',0)<=128 or cfg.get('full_ele',True) and cfg.get('ele_size',0):raise ValueError('Boundary populations require full_ele: false and a nonnegative integer ele_size')
    if type(cfg.get('rand_ratio',.2)) not in (int,float) or not 0<=cfg.get('rand_ratio',.2)<=1:raise ValueError('rand_ratio must be between zero and one')
    return symbols


def lower_envelope(points):
    """Lower convex chain for (atomic fraction, enthalpy/atom); only genuine, supplied references."""
    lowest={}
    for x,h in points:
        if not (0<=x<=1 and math.isfinite(h)):raise ValueError('Invalid binary composition or enthalpy')
        lowest[x]=min(lowest.get(x,h),h)
    chain=[]
    for x,h in sorted(lowest.items()):
        while len(chain)>=2:
            (x0,h0),(x1,h1)=chain[-2:]
            if (x1-x0)*(h-h1)>(h1-h0)*(x-x1):break
            chain.pop()
        chain.append((x,h))
    if not chain:raise ValueError('Empty binary hull reference population')
    return chain


def reference(x,chain):
    i=bisect_left(chain,(x,-math.inf))
    if i<len(chain) and chain[i][0]==x:return chain[i][1]
    if i==0 or i==len(chain):raise ValueError('Composition outside sampled hull domain')
    (a,y),(b,z)=chain[i-1:i+1];return y+(z-y)*(x-a)/(b-a)


def main():
    from magus.entrypoints.main import main as native
    from magus.fitness import EhullFitness
    from magus.search.search import Magus
    from magus_cpu_input import mapping
    root=Path.cwd();symbols=inputs(mapping(root/'config.yaml',None));state={'generation':None,'best':False};original=EhullFitness.calc;step=Magus.one_step;update=Magus.update_best_pop
    def watched(calc,pop):
        result=original(calc,pop)
        if state['generation'] is None:raise ValueError('Unassociated native binary fitness call')
        rows=[{'id':a.info['identity'],'counts':[a.get_chemical_symbols().count(s) for s in symbols], 'enthalpy':float(a.info['enthalpy']),'ehull':float(a.info['ehull']),'fitness':float(a.info['fitness']['ehull'])} for a in pop]
        with (root/'binary-fitness.jsonl').open('a',encoding='utf-8') as out:out.write(json.dumps({**state,'rows':rows},allow_nan=False)+'\n')
        return result
    def generation(m):
        state['generation']=int(m.curgen)
        try:return step(m)
        finally:state['generation']=None
    def best(m):
        state['best']=True
        try:return update(m)
        finally:state['best']=False
    with (root/'binary-fitness.jsonl').open('x'):pass
    EhullFitness.calc=watched;Magus.one_step=generation;Magus.update_best_pop=best
    try:native()
    finally:EhullFitness.calc=original;Magus.one_step=step;Magus.update_best_pop=update


def observe(root,cfg,last):
    import numpy as np
    from ase.io.trajectory import Trajectory
    from ase.units import GPa
    if __package__:from .magus_cpu_output import identity,publish
    else:from magus_cpu_output import identity,publish
    symbols=inputs(cfg);calc=cfg['MainCalculator'];p=calc.get('pressure',0.);eps=calc.get('eps',.05)
    if last!=cfg['numGen']:raise ValueError('Missing configured binary search generations')
    files={};states={};union={};generations=[];expected_best=[];parents=set()
    def track(n):
        result=identity(root/n,root);files[n]=result['sha256'];return root/n
    def read_pop(kind,n=''):
        with Trajectory(track(f'results/{kind}{n}.traj')) as pop:return list(pop)
    def state(a):
        syms=a.get_chemical_symbols();counts=[syms.count(s) for s in symbols];e=float(a.info['energy']);h=float(a.info['enthalpy']);f=np.asarray(a.info['forces']);key=a.info['identity']
        if sum(counts)!=len(a) or not a.pbc.all() or not isinstance(key,str) or not math.isfinite(e) or not math.isclose((e+p*GPa*a.get_volume())/len(a),h,abs_tol=TOL,rel_tol=0) or f.shape!=(len(a),3) or not np.isfinite(f).all():raise ValueError('Invalid binary candidate composition, geometry, energy, forces or enthalpy')
        return {'id':key,'formula':a.get_chemical_formula(),'counts':counts,'fraction':counts[1]/sum(counts),'enthalpy':h,'max_force':float(np.linalg.norm(f,axis=1).max())}
    def selected(pop,allowed):
        ids=[]
        for a in pop:
            k=a.info['identity']
            if k not in allowed or state(a)!=states[k]:raise ValueError('Selection does not match calculated binary candidate '+str(k))
            ids.append(k)
        return ids
    trace=track('binary-fitness.jsonl');calls={}
    if trace.stat().st_size>32*1024*1024:raise ValueError('Binary fitness trace exceeds inspection budget')
    for line in trace.read_bytes().splitlines():
        call=json.loads(line);calls.setdefault(call['generation'],[]).append(call)
    if set(calls)!=set(range(1,last+1)):raise ValueError('Missing native binary fitness calls')
    for n in range(1,last+1):
        inp=read_pop('init',n);raw=read_pop('raw',n);init={a.info['identity']:a for a in inp};current={};lineage={}
        for a in raw:
            s=state(a);k=s['id'];before=init.get(k)
            if before is None or k in states or sorted(before.numbers)!=sorted(a.numbers):raise ValueError('Unexpected or repeated calculated binary candidate')
            parent=before.info.get('parents') or []
            if not isinstance(parent,list) or not set(parent)<=parents:raise ValueError('Unknown binary search parent')
            states[k]=current[k]=s;lineage[k]=parent
        pop=read_pop('gen',n);gen=selected(pop,current);good=selected(read_pop('good',n),set(gen)|set(union));keep=selected(read_pop('keep',n),set(good));selection=json.loads(track(f'results/selection{n}.json').read_bytes());events=selection['events']
        if selection['generation']!=n or selection['complete'] is not True:raise ValueError('Incomplete native binary selection record')
        union.update({k:states[k] for k in gen});best_calls=[];artificial=0;checks=0
        for call in calls[n]:
            points=[];rows=call['rows']
            for r in rows:
                s=states.get(r['id'])
                if not s or s['counts']!=r['counts'] or not math.isclose(s['enthalpy'],r['enthalpy'],abs_tol=TOL,rel_tol=0):raise ValueError('Binary fitness reference differs from the evaluated candidate')
                points.append((s['fraction'],s['enthalpy']))
            pseudo=len({x for x,h in points})==1
            # This is the pinned native rank-deficiency rule, not calculated pure-element physics.
            chain=lower_envelope(points+([(0.,100.),(1.,100.)] if pseudo else []));artificial+=int(pseudo)
            for r,(x,h) in zip(rows,points):
                if not (abs((h-reference(x,chain))-r['ehull'])<=TOL and abs(r['fitness']+r['ehull'])<=TOL):raise ValueError('Native binary hull distance or fitness sign differs from independent envelope')
                checks+=1
            if call['best']:best_calls.append(rows)
        if len(best_calls)!=1 or [r['id'] for r in best_calls[0]]!=good:raise ValueError('Missing native best-selection reference population')
        ranked=best_calls[0];bestfit=max(r['fitness'] for r in ranked)
        # bestind compares native float dominator counts exactly, not the reporting tolerance.
        best=[r['id'] for r in ranked if r['fitness']==bestfit];expected_best.extend(best)
        reps={ev['identity']:ev['representative'] for ev in events if ev['reason']=='duplicate' and ev['stage']=='good'};parents=set(keep)|{reps.get(k,k) for k in gen}
        generations.append({'generation':n,'returned':len(current),'proposed':len(init),'survivors':gen,'keep':keep,'best':best,'calls':len(calls[n]),'reference_checks':checks,'artificial_reference_calls':artificial,'best_artificial_reference':len({tuple(r['counts'][i]/sum(r['counts']) for i in range(2)) for r in ranked})==1,'good':[dict(states[r['id']],native_ehull=r['ehull'],native_fitness=r['fitness']) for r in ranked],'lineage':lineage})
    if selected(read_pop('best'),states)!=expected_best:raise ValueError('Native best history differs from per-generation fitness records')
    joint=lower_envelope([(s['fraction'],s['enthalpy']) for s in union.values()]);points=[dict(s,pooled_ehull=s['enthalpy']-reference(s['fraction'],joint)) for s in union.values()];full=joint[0][0]==0 and joint[-1][0]==1
    for row in points:
        row['formation_enthalpy']=row['enthalpy']-((1-row['fraction'])*joint[0][1]+row['fraction']*joint[-1][1]) if full else None
    report={'mode':'binary-emt-hull','symbols':symbols,'pressure_GPa':p,'eps_eV_A':eps,'generations':generations,'best':expected_best,'pooled':points,'vertices':joint,'sampled_both_endmembers':full,'config_sha256':identity(root/'config.yaml',root)['sha256'],'template_sha256':identity(root/'inputFold'/calc['jobPrefix']/'emt.yaml',root)['sha256'],'template':'inputFold/'+calc['jobPrefix']+'/emt.yaml','files':files}
    if (root/'formula-pool.txt').is_file():report['pool_sha256']=identity(root/'formula-pool.txt',root)['sha256']
    publish(root/REPORT,json.dumps(report,sort_keys=True,allow_nan=False).encode());return report


if __name__=='__main__':
    sys.path.insert(0,str(Path(__file__).resolve().parent));main()
