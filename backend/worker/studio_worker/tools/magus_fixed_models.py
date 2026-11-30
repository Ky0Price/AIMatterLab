"""Queue contracts for existing native neural potentials. No scientific imports on the login service."""
from pathlib import Path
import re

DRIVER = 'magus_fixed_model_queue.py'
RUNTIME = 'fixed-model-runtime.json'
HISTORY = 'mattersim-histories.zip'
COMMIT = 'eff10ec6c1edf641b57fc320883f01ae21b51e5c'
MANIFEST = 'abcc255216d69a5b2f388715716dc80f9a9671fa7db886a5fa75ccfa9a5a28db'
RECIPES = {
    'magus-calculate-chgnet-cpu': ('chgnet','cpu','scf'),
    'magus-calculate-chgnet-cuda': ('chgnet','cuda','scf'),
    'magus-calculate-chgnet-cpu-relax': ('chgnet','cpu','relax'),
    'magus-calculate-chgnet-cuda-relax': ('chgnet','cuda','relax'),
    'magus-calculate-mattersim-scf': ('mattersim-noselect','cuda','scf'),
    'magus-calculate-mattersim-relax': ('mattersim-noselect','cuda','relax'),
}
HEX = re.compile('[a-f0-9]{64}')
BASE = {'config':('config.yaml','yaml'),'structures':('structures.traj','ase-traj')}


def files(plan,stage='MSIM'):
    if plan not in RECIPES.values() or not isinstance(stage,str) or not re.fullmatch('[A-Za-z0-9][A-Za-z0-9_-]{0,63}',stage):raise ValueError('Select a native neural potential and a named serial stage')
    if plan[0]=='chgnet':return dict(BASE)
    d='inputFold/'+stage+'/'
    return {**BASE,'settings':(d+'mattersim_setting.yaml','yaml'),'checkpoint':(d+'msim_pot.pth','model-weights')}


def ports(plan,names):
    names=set(names);models=[n for n in names if n.endswith('/msim_pot.pth')];stage=models[0].split('/')[1] if len(models)==1 and models[0].count('/')==2 else 'MSIM'
    result=files(plan,stage)
    if names!={n for n,_ in result.values()}:raise ValueError('Bind only the configuration, trajectory and model files required by this potential')
    return result


def local_driver(plan):
    if plan not in RECIPES.values():raise ValueError('Unknown fixed potential calculation')
    name,device,mode=plan
    if name=='chgnet':return ('magus_chgnet_relax.py' if mode=='relax' else 'magus_chgnet.py'),[device]
    return ('magus_mattersim.py' if mode=='scf' else 'magus_mattersim_relax.py'),[]


def helpers(plan):
    driver,_=local_driver(plan)
    result=['magus_fixed_models.py','magus_frames.py','magus_cpu_output.py','magus_cpu_input.py','source_git_identity.py',driver]
    if plan[-1]=='relax':result.extend(['magus_chgnet.py' if plan[0]=='chgnet' else 'magus_mattersim.py','magus_model_relax.py','magus_tblite_queue.py'])
    return result


def binding(plan,runtime):
    """Pin the tested implementation and, for a bundled model, the exact installed checkpoint."""
    if plan not in RECIPES.values() or not isinstance(runtime,dict):raise ValueError('Incomplete compute-node model identity')
    chg=plan[0]=='chgnet';required=['version','ase','torch','implementation_sha256',*(['pymatgen','model_version','checkpoint','sha256'] if chg else [])]
    if any(not isinstance(runtime.get(k),str) or not runtime[k] for k in required) or not HEX.fullmatch(runtime['implementation_sha256']):raise ValueError('Incomplete compute-node library or implementation identity')
    if chg and (not HEX.fullmatch(runtime['sha256']) or runtime['model_version']!='0.3.0' or not Path(runtime['checkpoint']).is_absolute()):raise ValueError('Select the installed CHGNet 0.3.0 checkpoint')
    return {'calculator':plan[0],'device':plan[1],'mode':plan[2],**{k:runtime[k] for k in required}}


def check_run(run,plan,actual,entry):
    b=run['bound_invocation'];v=b['version'];owner=b['owner'];args=[entry,*plan]
    if run['resources']['gpus']!=int(plan[1]=='cuda') or v['tool_executable']!=entry or b['argv']!=run['command'] or run['command'][1:]!=args:raise ValueError('Fixed-model executable, allocation or operation differs from the reviewed invocation')
    if owner['kind']=='configuration' and 'activation_id' not in v and 'magus_fixed_model' not in v:return
    if owner['kind']!='magus-job' or not owner.get('activation_id') or owner['activation_id']!=v.get('activation_id') or v.get('magus_fixed_model')!=actual:raise ValueError('The tested potential environment differs from this independent project job')


def report_name(plan):return ('chgnet' if plan[0]=='chgnet' else 'mattersim')+'-results.json'


def history_name(plan):
    if plan not in RECIPES.values() or plan[-1]!='relax':raise ValueError('Optimization histories require a bound relaxation')
    return 'chgnet-histories.zip' if plan[0]=='chgnet' else HISTORY


def outputs(plan):
    return [report_name(plan),RUNTIME,'out.traj','magus-frames.jsonl','magus-receipt.json',*([history_name(plan)] if plan[-1]=='relax' else [])]


def collection(run):
    entry=str(Path(__file__).with_name(DRIVER).resolve());cmd=run.get('command') or [];plan=tuple(cmd[2:])
    if cmd[1:2]!=[entry] or plan not in RECIPES.values() or (run.get('bound_invocation') or {}).get('version',{}).get('tool_executable')!=entry:return ()
    return tuple('simulation/'+n for n in outputs(plan))


def validate_result(plan,q,frozen,actual,trajectory):
    expected={'config.yaml':q['config_sha256'],'structures.traj':q['input_sha256']}
    if plan[0]!='chgnet':
        io=files(plan,q['stage']);model=io['checkpoint'][0];expected.update({io['settings'][0]:q['template_sha256'],model:q['model_sha256']})
        if q['model']!=model or q['sha256']!=q['model_sha256']:raise ValueError('Loaded MatterSim checkpoint differs from the selected model')
    if (frozen!=expected or q['calculator']!=plan[0] or q['mode']!=plan[2] or q['device']!=('cpu' if plan[1]=='cpu' else 'cuda:0') or binding(plan,q['runtime'])!=actual or q['output_sha256']!=trajectory):raise ValueError('The scientific report does not match the project inputs, runtime, device or output trajectory')
