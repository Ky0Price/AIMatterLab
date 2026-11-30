"""Data contract for the pinned MAGUS naive connector; no engine imports."""
import math
from pathlib import Path
import re

DRIVER='magus_stage_driver.py'
REPORT='calculator-stages.json'
POOL_RECIPE='magus-search-stages-pool'
POOL='formula-pool.txt'
POOL_HELPERS=('magus_stage_composition.py','magus_tblite_queue.py')
POOL_OUTPUTS=('stage-composition.json','stage-populations.zip')
if __package__:
    from .magus_stage_names import PROFILES, DEFAULT, MAX_STAGES, MOLECULAR_ONLY
else:
    from magus_stage_names import PROFILES, DEFAULT, MAX_STAGES, MOLECULAR_ONLY
GA_HELPER='magus_search_operators.py'
SEED_HELPER='magus_search_seeds.py'
SEARCH_HELPERS=(GA_HELPER,SEED_HELPER,'magus_search_similarity.py','magus_search_fitness.py')
GA_OUTPUTS=('stage-operators.json','stage-lineage.zip')
HELPERS=('magus_stage_plan.py','magus_stage_names.py','magus_stage_potentials.py','magus_quip.py','magus_gap.py','magus_cpu_input.py','magus_cpu_output.py','magus_frames.py','source_git_identity.py')
COMMIT='eff10ec6c1edf641b57fc320883f01ae21b51e5c'
MANIFEST='abcc255216d69a5b2f388715716dc80f9a9671fa7db886a5fa75ccfa9a5a28db'
STAGE=re.compile('[A-Za-z0-9][A-Za-z0-9_-]{0,63}')
# Only these science controls are indexed by upstream need_convert. Pressure is shared.
OPTIONS={'eps','maxStep','optimizer','maxMove','relaxLattice'}
OPTIMIZERS={'bfgs','lbfgs','fire','gpmin','bfgsline','scipyfminbfgs','scipyfmincg'}


def decode(text):
    if not isinstance(text,str) or len(text)>1024:raise ValueError('Select an ordered sequence of native stages')
    stages=[]
    for pair in text.split(','):
        stage,sep,profile=pair.partition(':')
        if not sep or not STAGE.fullmatch(stage) or profile not in PROFILES or any(row['stage']==stage for row in stages):
            raise ValueError('Use distinct project stage names and supported potential profiles')
        spec=PROFILES[profile];files={role:f'inputFold/{stage}/{leaf}' for role,(leaf,_) in spec['inputs'].items()}
        primary='settings' if 'settings' in files else 'model'
        stages.append({'stage':stage,'calculator':spec['calculator'],'profile':profile,'file':files[primary],'files':files})
    if not 2<=len(stages)<=MAX_STAGES:raise ValueError(f'Select 2–{MAX_STAGES} stages for this connector')
    return stages


def binding(function,params):
    if not isinstance(params,dict) or function not in ('calculate','search'):raise ValueError('Select independent calculation or serial search')
    if 'stage_pool' in params and type(params['stage_pool']) is not bool:raise ValueError('Select an explicit project formula pool or leave it disabled')
    if set(params)-({'stage_chain','mode'} if function=='calculate' else {'stage_chain','stage_pool'}):raise ValueError('This fixed-potential connector does not train or dispatch scheduler children')
    stages=decode(params.get('stage_chain'));mode=params.get('mode','relax')
    if mode not in ('scf','relax'):raise ValueError('Use SCF or relaxation')
    if mode=='relax' and any(s['calculator']=='quip' for s in stages) and any(s['profile'] in MOLECULAR_ONLY for s in stages):raise ValueError('Molecular xTB and periodic QUIP cannot relax the same structures')
    if function=='search' and any(s['profile'] in MOLECULAR_ONLY for s in stages):raise ValueError('The bulk search requires a periodic calculator; molecular xTB is calculate-only')
    return {'function':function,'connector':'naive','mode':mode,'stages':stages,**({'stage_pool':True} if params.get('stage_pool') else {}),'expected_order':[s['stage'] for s in (stages[-1:] if mode=='scf' else stages)]}


def ports(plan,seed_files=()):
    base={'config':('config.yaml','yaml')}
    if plan['function']=='calculate':base['structures']=('structures.traj','ase-traj')
    if seed_files:
        if plan['function']!='search' or len(seed_files)>128:raise ValueError('Seed files require a search draft within the project input limit')
        if __package__:from . import magus_search_seeds as seeds
        else:import magus_search_seeds as seeds
        base.update(seeds.ports(seed_files))
    if plan.get('stage_pool'):base['formula-pool']=(POOL,'text')
    for i,s in enumerate(plan['stages'],1):
        for role,name in s['files'].items():
            port=f'stage-{i}'+('' if name==s['file'] else '-'+role)
            base[port]=(name,PROFILES[s['profile']]['inputs'][role][1])
    if len(base)>128:raise ValueError('A stage draft supports at most 128 project inputs')
    return base


def native_args(plan):
    return (['calculate','structures.traj','-i','config.yaml','--mode',plan['mode']] if plan['function']=='calculate' else ['search','-i','config.yaml',*(['--formula-pool',POOL] if plan.get('stage_pool') else [])])


def finite(v):return type(v) in (int,float) and math.isfinite(v)


def config(plan,cfg):
    stages=plan['stages'];expected=[s['stage'] for s in stages]
    base={'symbols','formula','MainCalculator','pressure'}
    search={'formulaType','structureType','spacegroup','min_n_atoms','max_n_atoms','volRatio','dRatio','initSize','popSize','numGen','saveGood','goodSize','randRatio'}
    if plan['function']=='search':
        if __package__:from .magus_search_operators import FIELDS
        else:from magus_search_operators import FIELDS
        if __package__:from . import magus_search_fitness as fitness
        else:import magus_search_fitness as fitness
        search |= FIELDS | fitness.FIELDS | {'check_seed','Comparator','Fingerprint','symprec'}
        if isinstance(cfg,dict):fitness.declaration(cfg)
        if isinstance(cfg,dict) and 'check_seed' in cfg and type(cfg['check_seed']) is not bool:raise ValueError('Use a YAML boolean for check_seed')
    if plan.get('stage_pool'):
        if __package__:from . import magus_stage_composition as pools
        else:import magus_stage_composition as pools
        search|=pools.FIELDS
    if not isinstance(cfg,dict) or set(cfg)-(base|(search if plan['function']=='search' else set())):
        raise ValueError('Use one MainCalculator; select search generation and population controls only for search')
    c=cfg.get('MainCalculator')
    if not isinstance(c,dict) or set(c)-OPTIONS-{'connect','mode','calculator','jobPrefix','pressure'} or c.get('connect','naive')!='naive' or c.get('jobPrefix')!=expected or c.get('calculator')!=[s['calculator'] for s in stages]:
        raise ValueError('The native MainCalculator stage order or connector differs from the reviewed draft')
    if c.get('mode')!='serial' and c.get('mode')!=['serial']*len(stages):raise ValueError('Use serial execution in each native stage')
    for key in OPTIONS & c.keys():
        values=c[key] if isinstance(c[key],list) else [c[key]]*len(stages)
        if len(values)!=len(stages):raise ValueError('Expected one shared value or one per native stage: '+key)
        for v in values:
            if not (type(v) is bool if key=='relaxLattice' else type(v) is int and v>=0 if key=='maxStep' else isinstance(v,str) and v in OPTIMIZERS if key=='optimizer' else finite(v) and v>0):raise ValueError('Invalid calculator stage option: '+key)
    if any(not finite(p) for p in (cfg.get('pressure',0),c.get('pressure',0))):raise ValueError('Shared pressure must be finite (GPa)')
    syms=cfg.get('symbols');formula=cfg.get('formula')
    if not isinstance(syms,list) or not syms or not all(isinstance(s,str) and re.fullmatch('[A-Z][a-z]?',s) for s in syms) or len(set(syms))!=len(syms):raise ValueError('Select the elements present in the project')
    if plan.get('stage_pool'):pools.composition(cfg)
    elif not isinstance(formula,list) or len(formula)!=len(syms) or not all(type(v) is int and v>0 for v in formula):raise ValueError('Use a positive integer formula matching the element order or bind a pool for variable composition')
    if plan['function']=='search':
        if cfg.get('structureType','bulk')!='bulk' or not plan.get('stage_pool') and cfg.get('formulaType','fix')!='fix':raise ValueError('Use bulk geometry and bind a project formula pool for variable composition')
        if 'pressure' in cfg:raise ValueError('Set the shared search pressure under MainCalculator')
        for k,limit in {'min_n_atoms':256,'max_n_atoms':256,'initSize':128,'popSize':128,'numGen':100,'saveGood':128,'goodSize':128}.items():
            if k in cfg and (type(cfg[k]) is not int or not 1<=cfg[k]<=limit):raise ValueError('Invalid bulk search size: '+k)
        for k in ('popSize','numGen','saveGood'):
            if k not in cfg:raise ValueError('Supply native search setting '+k)
    for i,s in enumerate(stages):
        if s['calculator']=='xtb' and s['stage'] in plan['expected_order']:
            lattice=c.get('relaxLattice',True);lattice=lattice[i] if isinstance(lattice,list) else lattice
            if c.get('pressure',cfg.get('pressure',0))!=0 or plan['mode']=='relax' and lattice:raise ValueError('Molecular xTB takes zero pressure and fixed-cell relaxation')
    return c


def recipe_function(recipe_id):return {'magus-calculate-stages':'calculate','magus-search-stages':'search',POOL_RECIPE:'search'}.get(recipe_id)


def queue_args(argv):
    if len(argv) not in (6,7) or argv[2]!='queue' or argv[1]!=str(Path(__file__).with_name(DRIVER).resolve()):raise ValueError('Use a reviewed staged queue invocation')
    fn,mode,text=argv[3:6];extra=argv[6:]
    if extra and (fn!='search' or extra!=['pool']):raise ValueError('Only staged search accepts an explicit project formula pool')
    plan=binding(fn,{'stage_chain':text,**({'stage_pool':True} if extra else {}),**({'mode':mode} if fn=='calculate' else {})})
    if mode!=plan['mode']:raise ValueError('Search uses the native relaxation chain')
    return plan


def collection(run):
    entry=str(Path(__file__).with_name(DRIVER).resolve());argv=run.get('command') or []
    if len(argv) not in (6,7) or argv[1]!=entry or (run.get('bound_invocation') or {}).get('version',{}).get('tool_executable')!=entry:return ()
    plan=queue_args(argv);out=['out.traj'] if plan['function']=='calculate' else ['search-results.json','final-generation.traj','log.txt',*GA_OUTPUTS]
    if plan.get('stage_pool'):out.extend(POOL_OUTPUTS)
    return tuple('simulation/'+k for k in [REPORT,'magus-receipt.json','magus-frames.jsonl',*out])
