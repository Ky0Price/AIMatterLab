"""Named OpenKIM queue operations. The login Worker never imports a model library."""
from pathlib import Path, PurePosixPath
import re

DRIVER='magus_kim_queue.py'
RECIPES={'magus-calculate-kim':'calculate','magus-search-kim':'search'}
RUNTIME='kim-binding.json'
ARCHIVE='kim-native.zip'
BATCH='kim-batch.json'
MODE=re.compile(r'[A-Za-z][A-Za-z0-9_]*__MO_[0-9]{12}_[0-9]{3}')
DRIVER_ID=re.compile(r'[A-Za-z0-9_]+__MD_[0-9]{12}_[0-9]{3}')
HEX=re.compile('[a-f0-9]{64}')


def options(fn,geometry):
    if fn not in RECIPES.values() or geometry not in (('scf','fixed','variable') if fn=='calculate' else ('fixed','variable')):raise ValueError('Select a KIM single point or fixed/variable-cell relaxation; a search always relaxes candidates')
    return ('scf' if geometry=='scf' else 'relax'),geometry=='variable'


def names(fn):
    if fn not in RECIPES.values():raise ValueError('Unknown KIM operation')
    return ('kim-search.json','kim-search-loaded.json','final-generation.traj') if fn=='search' else ('kim-results.json','kim-loaded.json','out.traj')


def outputs(fn):
    return (*names(fn),BATCH,RUNTIME,ARCHIVE,'magus-frames.jsonl','magus-receipt.json',*(['search-results.json','log.txt'] if fn=='search' else []))


def helpers(fn):
    return ['magus_kim_plan.py','magus_kim.py','magus_kim_cell.py','source_git_identity.py','magus_cpu_input.py','magus_cpu_output.py','magus_frames.py','magus_tblite_queue.py',*(['magus_kim_search.py'] if fn=='search' else [])]


def binding(rt):
    if not isinstance(rt,dict):raise ValueError('Use an OpenKIM environment tested on the selected compute node')
    out={}
    for key,pattern in [('model',MODE),('driver',DRIVER_ID)]:
        item=rt.get(key)
        if not isinstance(item,dict) or not isinstance(item.get('id'),str) or len(item['id'])>220 or not pattern.fullmatch(item['id']) or not isinstance(item.get('path'),str) or not PurePosixPath(item['path']).is_absolute() or not isinstance(item.get('sha256'),str) or not HEX.fullmatch(item['sha256']):raise ValueError('Missing installed system-collection KIM '+key+' identity')
        out[key]={k:item[k] for k in ('id','path','sha256')}
    for key in ('api_version','api_path','kimpy','ase','implementation_sha256'):
        v=rt.get(key)
        if not isinstance(v,str) or not v or (key=='implementation_sha256' and not HEX.fullmatch(v)) or (key=='api_path' and not PurePosixPath(v).is_absolute()):raise ValueError('Incomplete OpenKIM API, Python wrapper or native plugin identity')
        out[key]=v
    return out


def check_config(cfg,rt,fn,geometry):
    c=cfg.get('MainCalculator') if isinstance(cfg,dict) else None;mode,variable=options(fn,geometry)
    if not isinstance(c,dict) or c.get('calculator') not in ('kim','KIM') or c.get('model')!=binding(rt)['model']['id'] or c.get('mode')!='serial' or (mode=='relax' and c.get('relaxLattice',True) is not variable):raise ValueError('Match the project KIM model, serial stage and cell option to this activation and job')


def authorize(run,fn,geometry,entry):
    options(fn,geometry);b=run['bound_invocation'];v=b['version'];owner=b['owner']
    if run['resources']['gpus']!=0 or v['tool_executable']!=entry or b['argv']!=run['command'] or run['command'][1:]!=[entry,fn,geometry]:raise ValueError('KIM allocation or arguments differ from the reviewed invocation')
    if run.get('engine')=='installation.check' and owner.get('kind')=='configuration' and owner.get('id') and 'activation_id' not in v and 'magus_kim' not in v:return None
    if owner.get('kind')!='magus-job' or not owner.get('activation_id') or owner['activation_id']!=v.get('activation_id') or run.get('engine')!='private.magus-'+fn+'-kim':raise ValueError('Select the compute project authorized for this OpenKIM operation')
    return binding(v.get('magus_kim'))


def collection(run):
    entry=str(Path(__file__).with_name(DRIVER).resolve());cmd=run.get('command') or [];version=(run.get('bound_invocation') or {}).get('version',{})
    if len(cmd)!=4 or cmd[1]!=entry or version.get('tool_executable')!=entry:return ()
    fn,g=cmd[2:];options(fn,g)
    return tuple('simulation/'+n for n in outputs(fn))
