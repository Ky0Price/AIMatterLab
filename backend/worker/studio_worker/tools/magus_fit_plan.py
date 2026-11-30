"""Shared binding for an explicit native plugin fit; no scheduler or science imports."""
from pathlib import Path
import math
import re

DRIVER='magus_fit_driver.py'
REPORT='potential-fit.json'
PROGRAM={'dp-otf':'dp','mace':'mace_run_train'}
MODELS={'dp-otf':('graph.pb',),'mace':('mace_fit.model','mace_pot.model','mace_desc.model')}
CONFIG={'dp-otf':'input.json','mace':'mace_train.yaml'}
METHOD={'dp-otf':'OTFDPCalculator.train','mace':'MACECalculator.train'}
RECIPES={'magus-fit-'+k+'-'+d:(k,d) for k in PROGRAM for d in ('cpu','cuda')}
HELPERS=('magus_fit_plan.py','magus_dataset_plan.py','magus_dataset_labels.py','magus_cpu_input.py','magus_cpu_output.py','magus_mtp_dataset.py','source_git_identity.py')


def helpers(plugin):return (*HELPERS,*(['magus_dp_dataset.py'] if plugin=='dp-otf' else []))


def operation(p):
    if set(p)-{'fit_plugin','model_device'} or p.get('fit_plugin') not in PROGRAM or p.get('model_device','cpu') not in ('cpu','cuda'):raise ValueError('Select an explicit native fit and CPU or single GPU')
    return p['fit_plugin'],p.get('model_device','cpu')


def ports(plugin):
    base={'config':('fit.yaml','yaml')}
    if plugin=='dp-otf':return {**base,'labels':('labels.traj','ase-traj')}
    if plugin=='mace':return {**base,'train':('train.xyz','extxyz'),'valid':('valid.xyz','extxyz')}
    raise ValueError('Unknown native trainer')


def outputs(plugin):return (*MODELS[plugin],CONFIG[plugin],'trainer.log')


def controls(plugin,c):
    required={'type_map','seed','batch_size','cutoff_A','steps' if plugin=='dp-otf' else 'epochs'}
    if not isinstance(c,dict) or set(c)!=required:raise ValueError('Set '+', '.join(sorted(required))+'; file paths and executable options are worker-owned')
    t=c['type_map'];length='steps' if plugin=='dp-otf' else 'epochs'
    if not isinstance(t,list) or not 1<=len(t)<=118 or not all(isinstance(s,str) and re.fullmatch('[A-Z][a-z]?',s) for s in t) or len(set(t))!=len(t):raise ValueError('Declare distinct chemical elements in type-ID order')
    if any(type(c[k]) is not int or not lo<=c[k]<=hi for k,lo,hi in [('batch_size',1,1024),('seed',0,2**31-1),(length,1,100000000)]):raise ValueError('Set a positive training length and batch size, and an integer seed')
    v=c['cutoff_A']
    if type(v) not in (float,int) or not math.isfinite(v) or v<=0:raise ValueError('Use a positive finite cutoff in angstroms')
    return c


def dp_backend(version):
    major=str(version).split('.',1)[0]
    if major=='2':return []  # The 2.x command is TensorFlow-only.
    if major=='3':return ['--tf']  # Do not let a multi-backend install silently select PyTorch.
    raise ValueError('Use a reviewed DeePMD-kit 2.x or 3.x TensorFlow training interface')


def verify(q,checked,assets):
    plugin=checked['plugin'];prefix=dp_backend(checked['runtime']['deepmd-kit']) if plugin=='dp-otf' else []
    argv=[[*prefix,'train','input.json'],[*prefix,'freeze','-o','graph.pb']] if plugin=='dp-otf' else [['--config','mace_train.yaml']]
    if any(q.get(k)!=v for k,v in checked.items()) or q.get('argv')!=argv or q.get('outputs')!=assets or set(assets)!=set(outputs(plugin)) or not all(a['size']>0 for a in assets.values()):raise ValueError('Collected trainer, input labels, commands or model files differ from this fit')
    if q.get('reloaded_models')!=(['graph.pb'] if plugin=='dp-otf' else ['mace_pot.model']*2):raise ValueError('Native post-training model load is missing')


def collection(run):
    entry=str(Path(__file__).with_name(DRIVER).resolve());cmd=run.get('command') or [];v=(run.get('bound_invocation') or {}).get('version',{})
    if len(cmd)!=5 or cmd[1:3]!=[entry,'queue'] or tuple(cmd[3:]) not in RECIPES.values() or v.get('tool_executable')!=entry:return ()
    return tuple('simulation/'+n for n in (REPORT,*outputs(cmd[3]),'magus-receipt.json'))


def programs(definition,profile):
    if not (op:=RECIPES.get(definition['id'])):return None
    from .magus_external import identities
    key=PROGRAM[op[0]];exe=profile['environment']['executables']
    if definition.get('dependencies')!=[key,'bwrap'] or not exe.get(key) or not exe.get('bwrap'):raise ValueError('Register '+key+' and bwrap in the training environment')
    return identities({key:exe[key]})
