"""Record each native KIM search relaxation; reconcile calculated candidates with native populations."""
import json
from pathlib import Path
import sys

import numpy as np
from ase.build import niggli_reduce
from ase.io import read
from ase.io.trajectory import Trajectory
from ase.units import GPa

if __package__:
    from . import magus_kim as kim,magus_kim_cell as cell
    from .magus_cpu_output import identity,publish
else:
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    import magus_kim as kim,magus_kim_cell as cell
    from magus_cpu_output import identity,publish

REPORT='kim-search.json'
LOADED='kim-search-loaded.json'


def inputs(cfg,parameters):
    name=kim.model_id(parameters.get('kim_model'));c=cfg['MainCalculator'];variable=parameters.get('kim_variable_cell',False)
    if (not isinstance(c,dict) or c.get('model')!=name or c.get('calculator') not in ('kim','KIM') or c.get('mode')!='serial' or type(variable) is not bool or c.get('relaxLattice',True) is not variable or cfg.get('formulaType','fix')!='fix' or cfg.get('structureType','bulk')!='bulk'):
        raise ValueError('Select a single serial KIM stage for a fixed-composition bulk search; match the model and relaxLattice to the draft')
    cell.settings(c);symbols=cfg.get('symbols')
    if not isinstance(symbols,list) or not symbols or not all(isinstance(s,str) for s in symbols):raise ValueError('Specify the elements for the KIM search')
    return name,symbols


def main(name,variable):
    from ase.calculators.kim.kimmodel import KIMModelCalculator
    from magus.calculators.kim import KIMCalculator
    from magus.search.search import Magus
    from magus.entrypoints.main import main as native
    from magus_cpu_input import mapping
    root=Path.cwd();cfg=mapping(root/'config.yaml',None);_,elements=inputs(cfg,{'kim_model':name,'kim_variable_cell':variable});runtime=kim.catalog(name);generations=[]
    original_evaluate=Magus.set_current_pop;original_relax=KIMCalculator.relax_
    def evaluate(search,pop):
        calc=search.main_calculator
        if type(calc) is not KIMCalculator or not isinstance(calc.relax_calc,KIMModelCalculator) or calc.relax_calc.model_name!=name or Path(runtime['driver']['path']) not in kim.mapped():raise ValueError('Search did not load the reviewed native KIM model and driver')
        supported,_=calc.relax_calc._kim_model.get_model_supported_species_and_codes()
        if set(elements)-set(supported):raise ValueError('KIM model does not cover the search species')
        n=search.curgen;base=calc.calc_dir;target=Path(base)/f'gen{n}';target.mkdir(exist_ok=False);calc.calc_dir=str(target);ids=[];stops=[];old_optimizer=calc.optimizer
        def batch(frames):
            result=[]
            for i,source in enumerate(frames):
                a=source.copy();a.calc=None;ids.append(a.info['identity'])
                for k in ('energy','enthalpy','forces','stress'):a.info.pop(k,None)
                one=original_relax(calc,[a],logfile=f'frame-{i:04d}.log',trajname=f'frame-{i:04d}.traj')
                if len(one)!=1 or one[0].info.get('identity')!=ids[-1] or not {'energy','enthalpy','forces','stress'}<=one[0].info.keys():raise ValueError('Incomplete KIM candidate: '+str(ids[-1]))
                result.extend(one)
            return result
        calc.relax_=batch
        if variable:calc.optimizer=cell.instrument(old_optimizer,stops)
        try:result=original_evaluate(search,pop)
        finally:del calc.relax_;calc.optimizer=old_optimizer;calc.calc_dir=base
        if not ids or variable and len(ids)!=len(stops):raise ValueError('Missing candidate optimization records')
        generations.append({'generation':n,'ids':ids,'optimizations':stops,'supported':list(supported)});return result
    Magus.set_current_pop=evaluate
    try:native()
    finally:Magus.set_current_pop=original_evaluate
    if not generations or kim.catalog(name)!=runtime:raise ValueError('KIM runtime changed during the search')
    publish(root/LOADED,json.dumps({'runtime':runtime,'generations':generations},sort_keys=True,allow_nan=False).encode())


def same_state(a,b):
    if not (np.array_equal(a.numbers,b.numbers) and a.pbc.all() and b.pbc.all() and np.allclose(a.cell,b.cell,atol=1e-9,rtol=0)):return False
    delta=a.get_scaled_positions(wrap=False)-b.get_scaled_positions(wrap=False)
    return np.allclose((delta-np.rint(delta))@a.cell.array,0,atol=1e-8,rtol=0)


def observe(root,cfg,params,last):
    model,symbols=inputs(cfg,params);calc=cfg['MainCalculator'];eps,limit=cell.settings(calc);p=calc.get('pressure',0);variable=params.get('kim_variable_cell',False);files={};previous_good=set();parents=set();evaluated={};expected=[];gens=[]
    def track(name):files[name]=identity(root/name,root);return root/name
    def pop(kind,n=''):return read(track(f'results/{kind}{n}.traj'),':')
    def selected(kind,n,allowed):
        ids=[]
        for a in pop(kind,n):
            k=a.info['identity'];ref=evaluated.get(k)
            if k not in allowed or ref is None or not same_state(a,ref) or any(not np.array_equal(ref.info[x],a.info[x]) for x in ('energy','enthalpy','forces','stress')):raise ValueError('Selection does not match a KIM calculation: '+str(k))
            ids.append(k)
        return ids
    loaded=json.loads(track(LOADED).read_bytes());rt=kim.catalog(model)
    if loaded['runtime']!=rt or len(loaded['generations'])!=last or cfg.get('numGen',last)!=last:raise ValueError('Different KIM environment or incomplete search')
    for n,record in enumerate(loaded['generations'],1):
        init=pop('init',n);raw=pop('raw',n);ids=record['ids'];rows=[]
        if (n!=record['generation'] or set(symbols)-set(record['supported']) or ids!=[a.info['identity'] for a in init] or ids!=[a.info['identity'] for a in raw] or not ids or len(record['optimizations'])!=(len(ids) if variable else 0)):raise ValueError('KIM evaluations differ from the native generation')
        for i,(a,b,key) in enumerate(zip(init,raw,ids)):
            lineage=a.info.get('parents') or [];f=np.asarray(b.info['forces']);s=np.asarray(b.info['stress']);e=float(b.info['energy']);h=float(b.info['enthalpy']);fm=float(np.linalg.norm(f,axis=1).max())
            if (not isinstance(key,str) or key in evaluated or not isinstance(lineage,list) or not set(lineage)<=parents or not np.isfinite([e,h]).all() or f.shape!=(len(b),3) or s.shape!=(6,) or not np.isfinite(f).all() or not np.isfinite(s).all() or abs((e+p*GPa*b.get_volume())/len(b)-h)>1e-8):raise ValueError('Invalid KIM candidate identity, parents or E+PV: '+str(key))
            start=a.copy();niggli_reduce(start);stem=f'calcFold/{calc["jobPrefix"]}/gen{n}/frame-{i:04d}';track(stem+'.log')
            with Trajectory(track(stem+'.traj')) as hist:
                end=hist[-1];steps=len(hist)-1
                if not same_state(start,hist[0]) or not same_state(b,end) or not 0<=steps<=limit or any(not np.allclose(v,w,atol=1e-8,rtol=0) for v,w in [(f,end.get_forces()),(s,end.get_stress()),(e,end.get_potential_energy())]):raise ValueError('KIM history endpoints do not match '+key)
                if variable:opt=cell.checked_history(hist,record['optimizations'][i],hist[0],b,p,eps,limit)
                else:
                    if any(not np.array_equal(im.cell.array,start.cell.array) for im in hist) or fm>=eps and steps!=limit:raise ValueError('KIM fixed-cell history or step limit differs: '+key)
                    opt={'steps':steps,'converged':fm<eps,'optimizer_fmax':fm,'initial_volume_A3':start.get_volume(),'final_volume_A3':b.get_volume()}
            evaluated[key]=b;rows.append({'id':key,'parents':lineage,'origin':a.info.get('origin'),'formula':b.get_chemical_formula(),'energy_eV':e,'enthalpy_eV_atom':h,'max_force_eV_A':fm,'history':stem+'.traj',**opt})
        current=set(ids);gen=selected('gen',n,current);good=selected('good',n,previous_good|set(gen));keep=selected('keep',n,set(good));doc=json.loads(track(f'results/selection{n}.json').read_bytes());events=doc['events'];removed={v['identity'] for v in events if v['stage']=='gen' and v['reason'] in ('duplicate','failed_check')}
        if (doc.get('complete') is not True or doc.get('generation')!=n or doc.get('final_stage')!='raw' or removed!=current-set(gen) or any(v.get('representative') not in evaluated for v in events if v.get('reason')=='duplicate')):raise ValueError('Unexplained KIM search selection')
        replacements={v['identity']:v['representative'] for v in events if v['stage']=='good' and v['reason']=='duplicate'};parents=set(keep)|{replacements.get(k,k) for k in gen};previous_good=set(good)
        low=min(evaluated[k].info['enthalpy'] for k in good);best=[k for k in good if evaluated[k].info['enthalpy']==low];expected.extend(best);gens.append({'generation':n,'candidates':rows,'population':gen,'good':good,'keep':keep,'events':events,'best':best})
    if selected('best','',evaluated)!=expected or selected('good','',previous_good)!=gens[-1]['good']:raise ValueError('KIM best differs from native good population enthalpies')
    q={'mode':'kim-search','calculator':calc['calculator'],'variable_cell':variable,'runtime':rt,'pressure_GPa':p,'force_threshold_eV_A':eps,'max_steps':limit,'generations':gens,'best':expected,'config_sha256':kim.digest(root/'config.yaml'),'final_sha256':files[f'results/gen{last}.traj']['sha256'],'files':files};publish(root/REPORT,json.dumps(q,sort_keys=True,allow_nan=False).encode());return q


if __name__=='__main__':
    name=kim.model_id(sys.argv.pop(1));var=sys.argv[1:2]==['--observe-cell']
    if var:sys.argv.pop(1)
    main(name,var)
