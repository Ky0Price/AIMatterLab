"""Named external programs and the data-only input contract for native serial calculate."""
import hashlib
import math
import os
from pathlib import Path
import re

# Registration is independent of dispatch. A program name never grants a runnable operation.
if __package__:
    from .magus_program_names import BACKENDS, PROGRAMS, CALCULATOR_FILES, CALCULATOR_PROGRAMS
    from . import magus_external_cards as cards
else:
    from magus_program_names import BACKENDS, PROGRAMS, CALCULATOR_FILES, CALCULATOR_PROGRAMS
    import magus_external_cards as cards
DRIVER = 'magus_external_calculate.py'
REPORT = 'external-calculation.json'
BASE_FILES = {'config.yaml','structures.traj'}
NAME = re.compile(r'[A-Za-z0-9][A-Za-z0-9_.+-]{0,95}')


def programs(values):
    if not isinstance(values,dict) or set(values)-set(PROGRAMS):
        raise ValueError('Select named external programs for this MAGUS resource')
    result = {}
    for name, raw in values.items():
        if not isinstance(raw,str) or not raw.startswith('/') or len(raw)>4096 or any(ord(c)<32 or c=='\\' for c in raw):
            raise ValueError('Select an absolute executable path for '+name)
        path = Path(raw).resolve(strict=True)
        if not path.is_file() or not os.access(path,os.X_OK):
            raise ValueError('Missing executable for '+name)
        result[name] = str(path)
    return result


def identities(paths):
    from studio_worker.infrastructure.util import stable_file_snapshot
    result={}
    for name,path in programs(paths).items():
        snap=stable_file_snapshot(path)
        result[name]={'path':path,'sha256':snap['sha256'],'size':snap['size']}
        if name=='magus_runtime':
            from .magus_native_models import catalog
            result[name]['native_models']=catalog(path)
        if name=='dp' and os.path.lexists(path+'.models.json'):
            from .magus_deepmd import installation
            result[name]['deepmd']=installation(path)
            if result[name]['deepmd']['program_sha256']!=snap['sha256']:raise ValueError('DeePMD model catalog belongs to a different installation')
        if name=='vasp_confine':
            from .magus_confine import installation
            result[name]['confine']=installation(path)
            if result[name]['confine']['program_sha256']!=snap['sha256']:raise ValueError('The confined VASP executable differs from the site release declaration')
    return result


def recipe_backend(recipe_id):
    return next((n for n in BACKENDS if recipe_id=='magus-calculate-external-'+n or n in cards.DEEPMD and recipe_id=='magus-calculate-external-'+n+'-cuda'),None)


def program_key(name):
    if not isinstance(name,str) or name not in BACKENDS:raise ValueError('Unknown native external calculator')
    return CALCULATOR_PROGRAMS.get(name,name)


def helpers(name):
    return ['magus_program_names.py','magus_external.py','magus_cpu_input.py','magus_cpu_output.py','magus_frames.py',cards.HELPERS[0],*([cards.HELPERS[1]] if name in cards.NAMES else []),*(['magus_'+name+'.py'] if name in ('castep','confine') else []),*(['magus_deepmd.py','magus_model_relax.py'] if name in cards.DEEPMD else []),*(['magus_mtp_fixed.py','magus_mtp_shared.py','magus_mtp_actions.py','magus_mtp_evaluation.py'] if name=='mtp-noselect' else []),'source_git_identity.py']


def dependencies(name):
    return [program_key(name),*(['bwrap'] if name in ('abacus',*cards.NAMES) else [])]


def queue_identity(definition, profile):
    name = recipe_backend(definition['id'])
    if name is None:return None
    key=program_key(name);exe=profile['environment']['executables'].get(key)
    if definition.get('dependencies')!=dependencies(name) or not all(profile['environment']['executables'].get(key) for key in dependencies(name)):
        raise ValueError('Register '+', '.join(dependencies(name))+' in this queue environment before binding the native calculator')
    result=identities({key:exe})
    if name in cards.DEEPMD and not result[key].get('deepmd'):raise ValueError('Register a trusted frozen-graph catalog beside the selected dp executable')
    return result


def file_map(name, names):
    names=set(names)
    if name not in BACKENDS or not BASE_FILES<=names or len(names)>128:
        raise ValueError('Bind config.yaml and structures.traj for a supported external calculator')
    extra=names-BASE_FILES
    if name in cards.NAMES:cards.stage_files(name,extra)
    if name=='gaussian' and extra or name=='abacus' and (not extra or not all(re.fullmatch(r'inputFold/[A-Za-z0-9][A-Za-z0-9_-]{0,63}/[A-Za-z0-9][A-Za-z0-9_.+-]{0,95}\.(?i:upf|orb)',x) for x in extra)):
        raise ValueError('Gaussian uses its named basis; ABACUS requires project UPF files and optional numerical orbitals')
    return {'config':'config.yaml','structures':'structures.traj'}


def native_args(name, mode):
    if name not in BACKENDS or mode not in ('scf','relax'):
        raise ValueError('Select a bound native calculator and SCF or relaxation')
    return ['calculate','structures.traj','-i','config.yaml','--mode',mode]


def finite(v):return type(v) in (int,float) and math.isfinite(v)


def settings(name, mode, cfg, names):
    native_args(name,mode);file_map(name,names)
    if not isinstance(cfg,dict) or set(cfg)-{'symbols','formula','MainCalculator','pressure'}-({'structureType'} if name=='confine' else set()):
        raise ValueError('This independent calculation takes symbols, formula, pressure and one MainCalculator')
    c=cfg.get('MainCalculator');symbols=cfg.get('symbols');stage=c.get('jobPrefix') if isinstance(c,dict) else None
    if not isinstance(symbols,list) or not symbols or not all(isinstance(s,str) and re.fullmatch('[A-Z][a-z]?',s) for s in symbols) or len(set(symbols))!=len(symbols):
        raise ValueError('Declare the distinct elements present in the project batch')
    if not isinstance(c,dict) or c.get('calculator')!=name or c.get('mode')!='serial' or not isinstance(stage,str) or not re.fullmatch('[A-Za-z0-9][A-Za-z0-9_-]{0,63}',stage):
        raise ValueError('MainCalculator must match the selected native backend, stage name and serial mode')
    for value in (c.get('pressure',0), cfg.get('pressure',0)):
        if not finite(value):raise ValueError('Pressure must be finite (GPa)')
    common={'calculator','mode','jobPrefix','pressure'}
    plan={'backend':name,'mode':mode,'stage':stage,'symbols':symbols,'pressure_GPa':c.get('pressure',cfg.get('pressure',0))}
    if name in cards.NAMES:
        if name=='confine' and 'structureType' in cfg:
            if c.get('structureType',cfg['structureType'])!=cfg['structureType']:raise ValueError('Choose one confinement geometry for the independent calculation')
            c={**c,'structureType':cfg['structureType']}
        return {**plan,**cards.settings(name,mode,c,set(names)-BASE_FILES,symbols,plan['pressure_GPa'])}
    if name=='gaussian':
        if set(c)-common-{'basis','xc','mult','charge','scf','maxStep','maxMove','eps','relaxLattice'}:
            raise ValueError('Use native Gaussian method, named basis, charge, multiplicity and optimizer controls only')
        method=c.get('xc','B3LYP');basis=c.get('basis','6-31+G*');scf=c.get('scf','maxcycle=100')
        if not isinstance(method,str) or method.lower() not in {'hf','rhf','uhf','rohf','b3lyp','pbe1pbe','pbepbe','m062x','wb97xd','mp2'}:
            raise ValueError('Select a named in-process Gaussian electronic method')
        if not isinstance(basis,str) or not re.fullmatch(r'(?:sto-3g|(?:3-21|6-31|6-311)\+{0,2}g(?:\*{0,2}|\([spdfl0-9,]+\))|(?:aug-)?cc-pv[dtq]z|def2(?:svp|tzvp|tzvpp|qzvp))',basis,re.I):
            raise ValueError('Select a Gaussian built-in basis, not a file or external provider')
        if not isinstance(scf,str) or not re.fullmatch(r'(?:maxcycle=[1-9][0-9]{0,4}|tight|verytight|qc|xqc)',scf,re.I):
            raise ValueError('Use a native Gaussian SCF convergence setting')
        if 'charge' in c and type(c['charge']) is not int or 'mult' in c and (type(c['mult']) is not int or c['mult']<1):raise ValueError('Use integer charge and positive integer multiplicity')
        if mode=='relax' and c.get('relaxLattice') is not False:raise ValueError('Select fixed-cell molecular relaxation with relaxLattice: false')
        if 'maxStep' in c and (type(c['maxStep']) is not int or c['maxStep']<=0) or any(not finite(c[k]) or c[k]<=0 for k in ('eps','maxMove') if k in c):raise ValueError('Invalid native optimizer controls')
    else:
        if set(c)-common-{'pp_map','basis_map','parameters'}:raise ValueError('Bind ABACUS pseudopotentials, basis and numerical controls; program paths come from the resource')
        files=set(BASE_FILES)
        for key,suffix in [('pp_map','.upf'),('basis_map','.orb')]:
            if key=='basis_map' and key not in c:continue
            value=c.get(key)
            if not isinstance(value,dict) or set(value)!=set(symbols) or not all(isinstance(n,str) and NAME.fullmatch(n) and n.lower().endswith(suffix) for n in value.values()):raise ValueError('Map every element to a staged '+suffix+' basename')
            files.update('inputFold/'+stage+'/'+n for n in value.values())
        if files!=set(names):raise ValueError('ABACUS file list differs from the selected pseudopotential and basis maps')
        opts=c.get('parameters',{})
        if not isinstance(opts,dict) or set(opts)-{'calculation','basis_type','ecutwfc','ecutrho','scf_thr','scf_nmax','kspacing','gamma_only','nspin','smearing_sigma','mixing_beta','force_thr_ev','stress_thr','relax_nmax'}:raise ValueError('Use inline numerical ABACUS options; do not select another input directory or program')
        if opts.get('calculation','scf')!=('scf' if mode=='scf' else 'cell-relax'):raise ValueError('Set calculation: cell-relax explicitly for native ABACUS relaxation')
        if opts.get('basis_type','pw') not in ('pw','lcao') or (opts.get('basis_type')=='lcao')!=('basis_map' in c):raise ValueError('Supply numerical orbitals for LCAO, or select plane waves without basis_map')
        if any(not finite(v) for k,v in opts.items() if k not in ('basis_type','calculation')):raise ValueError('Expected finite ABACUS numerical values')
    return plan


def digest(path):
    p=Path(path)
    if not p.is_file() or p.resolve(strict=True)!=p:raise ValueError('Missing or linked job file: '+str(p))
    with p.open('rb') as f:
        h=hashlib.sha256()
        for b in iter(lambda:f.read(1024*1024),b''):h.update(b)
    return h.hexdigest()


def collection(run):
    version=(run.get('bound_invocation') or {}).get('version',{});argv=run.get('command',[]);entry=str(Path(__file__).with_name(DRIVER).resolve())
    if version.get('tool_executable')==entry and len(argv)==5 and argv[1]==entry and (argv[2]=='queue' or argv[2]=='queue-cuda' and argv[3] in cards.DEEPMD) and argv[3] in BACKENDS:
        return tuple('simulation/'+n for n in (REPORT,'magus-receipt.json','out.traj','magus-frames.jsonl',*([cards.ARCHIVE] if argv[3] in cards.NAMES else ())))
    return ()
