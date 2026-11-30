"""Run the pinned PaMagus CPU process pools. Preserve native methods, optimizer and selection."""
import hashlib
import json
import os
from pathlib import Path
import sys


FIELDS={'num_para_generator','num_para_calc','kill_time','generator','rand_ratio'}
REPORT='parallel-search.json'


def options(params,cpus):
    if type(cpus) is not int or cpus<1:raise ValueError('Review the PaMagus CPU allocation')
    counts={k:params.get(k) for k in ('num_para_generator','num_para_calc')}
    if any(type(v) is not int or not 1<=v<=cpus for v in counts.values()):raise ValueError('Choose positive generator and calculator process counts within the CPU allocation')
    return counts


def inputs(config,params):
    if params.get('use_ml') or params.get('train_nep') or config.get('generator',{'mode':'serial'})!={'mode':'serial'}:raise ValueError('PaMagus does not combine ML or queue-backed generation with its process pools')
    if any(type(config.get(k)) is not int or config[k]!=params[k] for k in ('num_para_generator','num_para_calc')):raise ValueError('Set num_para_generator and num_para_calc in config.yaml to the reviewed process counts')
    if 'kill_time' in config and (type(config['kill_time']) is not int or config['kill_time']<1):raise ValueError('Use positive seconds for the native task timeout')
    if 'randRatio' in config and config.get('rand_ratio')!=config['randRatio']:raise ValueError('PaMagus reads rand_ratio, not randRatio. Specify rand_ratio or set both keys identically.')
    if 'rand_ratio' in config and (type(config['rand_ratio']) not in (float,int) or not 0<=config['rand_ratio']<=1):raise ValueError('Use a finite rand_ratio between zero and one')
    settings=config.get('MainCalculator',{})
    if settings.get('mode')!='serial' or settings.get('calculator') not in ('emt','lj','nep-noselect'):raise ValueError('Use a serial EMT, LJ or fixed NEP calculator for the parallel-search allocation')


def geometry(a,calculated=False):
    import numpy as np
    h=hashlib.sha256()
    for v,d in ((a.numbers,'<i4'),(a.pbc,'B'),(a.cell,'<f8'),(a.positions,'<f8')):h.update(np.asarray(v,dtype=d).tobytes())
    if calculated:
        for k in ('energy','forces'):h.update(np.asarray(a.info[k],dtype='<f8').tobytes())
    return h.hexdigest()


def verify(root,config,records,parent):
    from ase.io.trajectory import Trajectory
    from collections import Counter
    summary=[];total=0
    for g in range(1,config['numGen']+1):
        result={}
        for op,file,count in [('generation','init',config['num_para_generator']),('relaxation','raw',config['num_para_calc'])]:
            rows=sorted((r for r in records if (r['generation'],r['phase'])==(g,op)),key=lambda r:r['slot']);total+=len(rows)
            if [r['slot'] for r in rows]!=list(range(count)) or any(type(r['pid']) is not int or r['pid']==parent or r['pid']<1 for r in rows):raise ValueError(f'Missing native PaMagus return for generation {g}: {op}')
            with Trajectory(root/f'results/{file}{g}.traj','r') as frames:stored=[geometry(a,op=='relaxation') for a in frames]
            returned=[key for r in rows for key in r['frames']];target=config.get('initSize',config['popSize']) if g==1 else config['popSize']
            if op=='generation':
                # Native code clips rounded worker quotas before appending seeds. This route binds no seed files.
                if returned[:target]!=stored:raise ValueError('Native generation worker frames differ from the saved initial population')
                initial_count=len(stored)
            elif returned!=stored or len(stored)!=initial_count:
                raise ValueError('Not every submitted candidate has a returned raw relaxation in this generation')
            result[op]={'pids':sorted({r['pid'] for r in rows}),'slots':[{'slot':r['slot'],'pid':r['pid'],'returned':len(r['frames'])} for r in rows],'returned':len(returned),'saved':len(stored)}
        with Trajectory(root/f'results/gen{g}.traj','r') as selected:keys=[geometry(a,True) for a in selected]
        if not keys or Counter(keys)-Counter(stored):raise ValueError('Selected population differs from native PaMagus relaxations')
        summary.append({'index':g,'selected':len(keys),**result})
    if total!=len(records):raise ValueError('Unexpected generation or worker phase')
    return summary


def main():
    import multiprocessing as mp
    import threading
    import yaml
    from magus.calculators.base import ASECalculator,ASEClusterCalculator
    from magus.search.search_pa import PaMagus
    from magus.entrypoints.main import main as native
    if mp.get_start_method()!='fork':raise ValueError('The pinned PaMagus calculator bridge requires a Linux fork context')
    root=Path.cwd();store=root/'.pa-worker-returns';store.mkdir();cfg=yaml.safe_load((root/'config.yaml').read_bytes());parent=os.getpid()
    original=ASECalculator.__init__;registered=[]
    def bind(instance,**params):
        original(instance,**params);cls=instance.optimizer
        if cls.__qualname__!='ASECalculator.__init__.<locals>.MagusOptimizer' or cls.__module__!='magus.calculators.base':raise ValueError('Unexpected native optimizer class')
        # The declared local class is not picklable: expose the identical class to forked pool workers.
        # Keep __name__ unchanged (native ASECalculator inspects it). No new optimizer or reducer.
        module=sys.modules[cls.__module__];alias='_AIMatterLabPaOptimizer'+str(len(registered))
        if hasattr(module,alias):raise ValueError('Native optimizer alias already exists')
        registered.append((module,alias,cls,cls.__qualname__));setattr(module,alias,cls);cls.__qualname__=alias
    phases={PaMagus.get_init_pop_serial.__code__:'generation',PaMagus.relax_serial.__code__:'relaxation'}
    def observe(frame,event,value):
        if event!='return' or frame.f_code not in phases or value is None:return
        phase=phases[frame.f_code];args=frame.f_locals;gen=args['self'].curgen;slot=args['thread_num'];pid=os.getpid()
        with (store/f'{gen}-{phase}-{slot}.json').open('x') as out:json.dump({'generation':gen,'phase':phase,'slot':slot,'pid':pid,'frames':[geometry(a,phase=='relaxation') for a in value[0]]},out)
    cluster_relax=ASEClusterCalculator.relax_
    def relax(instance,pop,*,logfile,trajname):
        # Serial EMT/LJ delegates to ASECalculator.relax_ but the pinned wrapper drops PaMagus's two filenames.
        import re
        slot=re.fullmatch(r'aserelax([0-9]+)\.log',logfile)
        if instance.mode!='serial' or not slot or trajname!=f'calc{slot[1]}.traj':raise ValueError('Unexpected PaMagus relaxation request')
        try:return ASECalculator.relax_(instance,pop,logfile=logfile,trajname=trajname)
        finally:os.chdir(instance.work_dir)
    ASECalculator.__init__=bind;ASEClusterCalculator.relax_=relax;threading.setprofile(observe)
    try:native()
    finally:
        threading.setprofile(None);ASECalculator.__init__=original;ASEClusterCalculator.relax_=cluster_relax
        for module,alias,cls,qualname in registered:cls.__qualname__=qualname;delattr(module,alias)
    rows=[json.loads(p.read_bytes()) for p in store.glob('*.json')];summary=verify(root,cfg,rows,parent)
    with (root/REPORT).open('x') as out:json.dump({'mode':'native-pamagus','start_method':'fork','parent_pid':parent,'generations':summary,'optimizer_binding':'native class, fork-visible name','config_sha256':hashlib.sha256((root/'config.yaml').read_bytes()).hexdigest(),'final_sha256':hashlib.sha256((root/f"results/gen{cfg['numGen']}.traj").read_bytes()).hexdigest()},out,sort_keys=True)


if __name__=='__main__':main()
