"""Observe the pinned connector's own calls; never dispatch stages in place of MAGUS."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys

if __name__=='__main__' and not sys.flags.isolated:
    os.execv(sys.executable,[sys.executable,'-I','-B',str(Path(__file__).resolve()),*sys.argv[1:]])
sys.path.insert(0,str(Path(__file__).resolve().parent))
import magus_stage_plan as stage


def validate(root,plan,seed_files=()):
    # Import QUIP before the general ASE/SciPy readers so its Fortran runtime is unambiguous.
    quip_runtime=None;potentials=[]
    if any(s['calculator']=='quip' for s in plan['stages']):
        import magus_quip as quip
        import magus_stage_potentials as models
        quip_runtime=quip.runtime()
    from magus_cpu_input import mapping
    from magus_cpu_output import identity,inspect_trajectory
    cfg=mapping(root/'config.yaml',None);stage.config(plan,cfg)
    names={v[0] for v in stage.ports(plan,seed_files).values()}
    actual={p.relative_to(root).as_posix() for p in (root/'inputFold').rglob('*') if not p.is_dir()}
    if actual!={n for n in names if n.startswith('inputFold/')}:raise ValueError('Stage files differ from the reviewed order')
    inputs={n:identity(root/n,root)['sha256'] for n in sorted(names)}
    for s in plan['stages']:
        name=s['calculator'];p=root/s['file']
        if name=='quip':
            potentials.append(models.review(root,s,cfg['symbols'],inputs));continue
        if name=='nep-noselect':
            with p.open('rb') as f:header=f.readline(2049)
            if len(header)>2048:raise ValueError('Invalid NEP header')
            tokens=header.decode('ascii').split()
            if len(tokens)<3 or not tokens[0].startswith('nep') or not tokens[1].isdigit() or len(tokens[2:])!=int(tokens[1]) or set(cfg['symbols'])-set(tokens[2:]):raise ValueError('The native NEP file must declare all configured elements')
            continue
        if name=='lj':
            opts=mapping(p,{'sigma','epsilon','rc','ro','smooth'})
            if any(type(v) is not bool if k=='smooth' else not stage.finite(v) for k,v in opts.items()):raise ValueError('Use numerical LJ parameters and boolean smooth')
        elif name=='emt':
            if plan.get('stage_pool'):
                from ase.calculators.emt import parameters as emt_elements
                if set(cfg['symbols'])-set(emt_elements):raise ValueError('The EMT stage must cover every configured search element')
            opts=mapping(p,{'pressure'})
            if 'pressure' in opts and not stage.finite(opts['pressure']):raise ValueError('EMT template pressure must be finite')
        else:
            opts=mapping(p,{'method','accuracy','max_iterations','electronic_temperature',*({'solvent','cache_api'} if name=='xtb' else {'charge','multiplicity','verbosity'})})
            if any(not stage.finite(v) for k,v in opts.items() if k not in ('method','solvent','cache_api')):raise ValueError('Invalid tight-binding numerical settings')
            if any(not isinstance(opts[k],str) or not opts[k] or not all(c.isalnum() or c in '-_+' for c in opts[k]) for k in ('method','solvent') if k in opts):raise ValueError('Use named tight-binding methods and solvents')
            if 'cache_api' in opts and type(opts['cache_api']) is not bool:raise ValueError('cache_api must be boolean')
    if plan['function']=='calculate':
        from ase.io.trajectory import Trajectory
        inspect_trajectory(root/'structures.traj',root)
        active={s['calculator'] for s in plan['stages'] if s['stage'] in plan['expected_order']}
        with Trajectory(root/'structures.traj','r') as frames:
            for a in frames:
                if set(a.get_chemical_symbols())-set(cfg['symbols']) or a.constraints:raise ValueError('Use unconstrained atoms of the declared elements')
                if 'xtb' in active and a.pbc.any():raise ValueError('This xTB stage takes nonperiodic molecules')
                if 'quip' in active and not a.pbc.all():raise ValueError('Use 3D periodic structures for the selected QUIP potential')
    from importlib.metadata import packages_distributions,version
    from inspect import getfile
    from magus.calculators import _load_calculator
    from magus.calculators.base import AdjointCalculator
    import ase, numpy
    distributions=packages_distributions();runtime={}
    packages={'emt':('ase',),'lj':('ase',),'nep-noselect':('pynep',),'tblite':('tblite',),'xtb':('xtb',),'quip':('quippy',)}
    for name in dict.fromkeys(s['calculator'] for s in plan['stages']):
        cls=_load_calculator(name);module=Path(getfile(cls)).resolve(strict=True)
        runtime[name]={'plugin_sha256':hashlib.sha256(module.read_bytes()).hexdigest(),'packages':{dist:version(dist) for pkg in packages[name] for dist in distributions.get(pkg,())}}
    connector=Path(getfile(AdjointCalculator)).resolve(strict=True)
    composition={'potentials':potentials,'quip_runtime':quip_runtime} if potentials else {}
    if plan['function']=='search':
        import magus_search_operators as operators
        import magus_search_similarity as similarity
        import magus_search_fitness as fitness
        composition['ga']=operators.review(cfg)
        composition['ga']['fitness']=fitness.review(cfg)
        composition['ga']['similarity']=similarity.review(cfg)
    allowed_counts=None
    if plan.get('stage_pool'):
        import magus_stage_composition as pools
        composition['composition'],allowed_counts=pools.pool(root,cfg)
    elif (root/'formula-pool.txt').exists():raise ValueError('The selected stages did not bind a project formula pool')
    if plan['function']=='search':
        import magus_search_seeds as seeds
        composition['seed_files']=seeds.review(root,seed_files,cfg,inputs,allowed_counts)
        composition['check_seed']=cfg.get('check_seed',False)
    return {'plan':plan,'inputs':inputs,**composition,'runtime':{'ase':ase.__version__,'numpy':numpy.__version__,'connector_sha256':hashlib.sha256(connector.read_bytes()).hexdigest(),'plugins':runtime}}


def array_hash(frames):
    import numpy as np
    h=hashlib.sha256()
    for a in frames:
        for v,dtype in [(a.numbers,'<i4'),(a.positions,'<f8'),(a.cell,'<f8'),(a.pbc,'u1')]:h.update(np.asarray(v,dtype=dtype).tobytes())
    return h.hexdigest()


def execute(root,plan,checked):
    import numpy as np
    from magus.calculators import _load_calculator
    from magus.entrypoints.main import main as native
    import magus_stage_potentials as potentials
    selected={p['stage']:p for p in checked.get('potentials',[])}
    order=plan['expected_order'];calls=[];restores=[]
    def wrap(original,name):
        def observe(self,frames,*args,**kwargs):
            i=len(calls)%len(order);prefix=self.job_prefix
            if prefix!=order[i] or name!=next(s['calculator'] for s in plan['stages'] if s['stage']==prefix):raise ValueError('Unexpected native stage execution order')
            model=selected.get(prefix)
            if model and getattr(self,plan['mode']+'_calc') is not instances[prefix,plan['mode']]:raise ValueError('QUIP object at the stage call differs from its observed constructor')
            before=list(frames);start=array_hash(before)
            for a in before:
                a.calc=None
                for key in ('energy','forces','enthalpy','stress'):a.info.pop(key,None)
            out=original(self,before,*args,**kwargs)
            if plan['function']=='calculate' and len(out)!=len(before):raise ValueError('The native stage dropped a calculation frame')
            for a in out:
                if model and (np.shape(a.info.get('stress'))!=(6,) or not np.isfinite(a.info['stress']).all()):raise ValueError('Missing periodic QUIP stress at '+prefix)
                if not all(k in a.info for k in ('energy','forces','enthalpy')) or not np.isfinite(a.info['energy']) or not np.isfinite(a.info['enthalpy']) or np.shape(a.info['forces'])!=(len(a),3) or not np.isfinite(a.info['forces']).all():raise ValueError('Missing fresh energy, force or enthalpy labels at '+prefix)
            finish=array_hash(out)
            if plan['mode']=='scf' and start!=finish:raise ValueError('Native SCF changed geometry')
            calls.append({'stage':prefix,'calculator':name,'input_frames':len(before),'output_frames':len(out),'input_geometry_sha256':start,'output_geometry_sha256':finish,**({'model_sha256':model['model_sha256']} if model else {})})
            return out
        return observe
    try:
        method=plan['mode']+'_'
        for name in dict.fromkeys(s['calculator'] for s in plan['stages']):
            cls=_load_calculator(name);original=getattr(cls,method);restores.append((cls,method,cls.__dict__.get(method)))
            setattr(cls,method,wrap(original,name))
        sys.argv=['magus',*stage.native_args(plan)]
        with potentials.watch(root,checked.get('potentials',[]),checked.get('quip_runtime')) as (instances,loads):
            if plan['function']=='search':
                import magus_search_operators as operators
                import magus_search_seeds as seeds
                import magus_search_similarity as similarity
                import magus_search_fitness as fitness
                with (fitness.capture(checked['ga']['fitness']) as (fitness_counts,xrd_sample), seeds.capture(root,checked['seed_files'],checked['check_seed']) as seed_events,
                      similarity.capture(checked['ga']['similarity']) as similarity_counts, operators.capture() as generations):
                    native()
            else:native()
    finally:
        for cls,method,original in reversed(restores):
            if original is None:delattr(cls,method)
            else:setattr(cls,method,original)
    if not calls or len(calls)%len(order) or plan['function']=='calculate' and len(calls)!=len(order):raise ValueError('Incomplete native connector call sequence')
    from magus_cpu_output import identity,inspect_trajectory
    if plan.get('stage_pool'):
        import magus_stage_composition as pools
        observation=pools.observe(root,checked,create=True)
    elif plan['function']=='search':
        from magus_cpu_output import check
        observation=check('magus.search',root,{'staged_search':True})
    else:
        from ase.io.trajectory import Trajectory
        out=root/'out.traj';count=inspect_trajectory(out,root,calculated=True)
        with Trajectory(out,'r') as frames:
            if count!=calls[-1]['output_frames'] or array_hash(frames)!=calls[-1]['output_geometry_sha256']:raise ValueError('Final trajectory differs from the native stage output')
        observation={'status':'passed','path':'out.traj','frames':count,'artifacts':{'out.traj':{**identity(out,root),'frames':count}}}
    if checked['inputs']!={n:identity(root/n,root)['sha256'] for n in checked['inputs']}:raise ValueError('A reviewed stage input changed during execution')
    output=observation['path'];report={**checked,'executed':calls,'output':output,'output_sha256':observation['artifacts'][output]['sha256'],'frames':observation['frames']}
    if selected:
        observation['stage_potentials']=potentials.evidence(checked,calls,loads)
        report.update(model_loads=loads,stage_potentials=observation['stage_potentials'])
    if plan['function']=='search':
        observation['search_operators']=operators.finish(root,checked,observation,generations,seed_events,similarity_counts,fitness_counts,xrd_sample)
        report['operator_artifacts']={k:observation['artifacts'][k]['sha256'] for k in stage.GA_OUTPUTS}
    if plan.get('stage_pool'):report['pool_artifacts']={k:observation['artifacts'][k]['sha256'] for k in stage.POOL_OUTPUTS}
    with (root/stage.REPORT).open('x',encoding='utf-8') as f:json.dump(report,f,sort_keys=True,allow_nan=False)
    observation['artifacts'][stage.REPORT]=identity(root/stage.REPORT,root)
    return observation


def observe(root,checked):
    from magus_cpu_output import identity,inspect_trajectory
    p=checked['plan'];meta=identity(root/stage.REPORT,root)
    if meta['size']>4*1024*1024:raise ValueError('Stage report exceeds inspection limit')
    r=json.loads((root/stage.REPORT).read_bytes())
    if any(r.get(k)!=v for k,v in checked.items()) or any(identity(root/n,root)['sha256']!=h for n,h in checked['inputs'].items()):raise ValueError('Stage receipt differs from frozen inputs')
    calls=r['executed'];order=p['expected_order'];labels={s['stage']:s['calculator'] for s in p['stages']}
    if not calls or len(calls)%len(order) or any(c['stage']!=order[i%len(order)] or c['calculator']!=labels[c['stage']] for i,c in enumerate(calls)):raise ValueError('Unexpected stage call record')
    if p.get('stage_pool'):
        import magus_stage_composition as pools
        obs=pools.observe(root,checked,create=False)
        if r.get('pool_artifacts')!={k:obs['artifacts'][k]['sha256'] for k in stage.POOL_OUTPUTS}:raise ValueError('Composition evidence differs from the completed search')
    elif p['function']=='search':
        from magus_cpu_output import check
        obs=check('magus.search',root,{'staged_search':True})
    else:
        name='out.traj';count=inspect_trajectory(root/name,root,calculated=True)
        if len(calls)!=len(order) or any(c['input_frames']!=count or c['output_frames']!=count for c in calls):raise ValueError('Stage frame counts differ from final trajectory')
        obs={'status':'passed','path':name,'frames':count,'artifacts':{name:{**identity(root/name,root),'frames':count}}}
    if checked.get('potentials'):
        import magus_stage_potentials as potentials
        observed=potentials.evidence(checked,calls,r['model_loads'])
        if observed!=r['stage_potentials']:raise ValueError('QUIP stage report differs from the observed model loads and calls')
        obs['stage_potentials']=observed
    if p['function']=='search':
        import magus_search_operators as operators
        operators.collect(root,checked,obs,r.get('operator_artifacts'))
    if obs['path']!=r['output'] or obs['artifacts'][obs['path']]['sha256']!=r['output_sha256'] or obs['frames']!=r['frames']:raise ValueError('Stage receipt differs from the collected trajectory')
    obs['artifacts'][stage.REPORT]=meta;obs['stage_chain']={'connector':'naive','expected_order':order,'calls':len(calls),'report':stage.REPORT}
    obs['scope']='Native stage order and finite output labels; convergence and accuracy not independently checked'
    return obs


def main():
    action=sys.argv[1]
    if action=='observe':
        req=json.load(sys.stdin);print(json.dumps(observe(Path(req['directory']).resolve(),req['checked'])));return
    if action=='inspect':
        req=json.load(sys.stdin);p=stage.binding(req['function'],req['parameters']);print(json.dumps({'status':'passed','stage_chain':validate(Path(req['directory']).resolve(),p,req.get('seeds',[])),'scientific_status':'not_run'}));return
    if action not in ('local','queue'):raise ValueError('Unknown stage operation')
    tail=sys.argv[2:];seed_files=[]
    if action=='local' and '--seed-files' in tail:
        i=tail.index('--seed-files');seed_files=tail[i+1:];tail=tail[:i]
    fn=tail[0];p=stage.queue_args([sys.executable,__file__,'queue',*tail]);root=Path.cwd()
    if action=='queue':
        import magus
        from source_git_identity import git_identity
        src=Path(magus.__file__).resolve().parents[1];git=git_identity(src);manifest=src/'aimlab-tools/manifest.json'
        if git['dirty'] or git['commit']!=stage.COMMIT or manifest.resolve()!=manifest or hashlib.sha256(manifest.read_bytes()).hexdigest()!=stage.MANIFEST:raise ValueError('Select the clean, pinned MAGUS installation')
    if action=='queue':
        path=root.parent/'.studio/run.json'
        if path.resolve(strict=True)!=path or path.stat().st_size>2*1024*1024:raise ValueError('Invalid queue invocation record')
        r=json.loads(path.read_bytes());bound=r['bound_invocation'];entry=str(Path(__file__).resolve())
        owner=bound['owner'];v=bound['version'];setup=owner.get('kind')=='configuration' and 'activation_id' not in v
        recipe=stage.POOL_RECIPE if p.get('stage_pool') else 'magus-'+fn+'-stages'
        if not (setup or owner.get('kind')=='magus-job' and owner.get('activation_id') and owner['activation_id']==v.get('activation_id') and r['engine']=='private.'+recipe):raise ValueError('Stage job does not belong to the selected project activation')
        if (r['resources']['gpus']!=0 or bound['version']['tool_executable']!=entry or bound['argv']!=r['command'] or r['command'][1:]!=[entry,*sys.argv[1:]]):raise ValueError('Queue invocation differs from the frozen draft')
        seed_files=sorted(s['name'] for s in r['snapshots'] if s['name'].startswith('Seeds/'))
    checked=validate(root,p,seed_files)
    if action=='queue' and checked['inputs']!={s['name']:s['sha256'] for s in r['snapshots']}:raise ValueError('Stage and seed assets differ from the frozen draft')
    os.environ['CUDA_VISIBLE_DEVICES']='';obs=execute(root,p,checked)
    if action=='queue':
        from magus_frames import write_frames
        from magus_cpu_output import identity
        trajectory=obs['path'];assets=obs['artifacts']
        if fn=='search':
            with (root/trajectory).open('rb') as a,(root/'final-generation.traj').open('xb') as b:shutil.copyfileobj(a,b)
            final=identity(root/'final-generation.traj',root)
            if final['sha256']!=assets[trajectory]['sha256']:raise ValueError('Final generation changed during export')
            trajectory='final-generation.traj';assets[trajectory]=final
        view=write_frames(root,trajectory,assets[trajectory]['sha256'],obs['frames']);assets[view.name]=identity(view,root)
        models=[{'calculator':s['calculator'],'model':s['file'],'sha256':checked['inputs'][s['file']]} for s in p['stages'] if s['calculator']=='nep-noselect' and s['stage'] in p['expected_order']]
        # The existing frame viewer's models field is NEP-only. QUIP evidence lives in obs.stage_potentials.
        receipt={'status':'passed','native_exit_code':0,'function':fn,'source_commit':stage.COMMIT,'argv':stage.native_args(p),'models':models,'output_validation':obs}
        with (root/'magus-receipt.json').open('x') as f:json.dump(receipt,f,sort_keys=True,allow_nan=False)


if __name__=='__main__':main()
