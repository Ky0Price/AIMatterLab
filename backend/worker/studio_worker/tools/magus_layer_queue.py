"""Bind the actual layer generator and symmetry analysis used in the selected queue environment."""
import hashlib
import json
from pathlib import Path
import re

OP='generate-layer-pool'
RECIPE='magus-'+OP
RUNTIME='layer-runtime.json'
COMPONENTS={'magus_random','magus_layer','gensym_random','gensym_extension','spglib_analysis','spglib_extension','layer_geometry'}


def runtime():
    import inspect
    import ase,gensym,spglib
    from gensym import gensym as native_gen,random as gen_random
    from magus.generators import random
    from magus.populations import individuals
    from spglib import _spglib
    import magus_layer_generate
    from magus_cpu_output import identity
    modules={'magus_random':random,'magus_layer':individuals,'gensym_extension':native_gen,'gensym_random':gen_random,
             'spglib_analysis':inspect.getmodule(spglib.get_symmetry_layerdataset),'spglib_extension':_spglib,'layer_geometry':magus_layer_generate}
    files={}
    for k,m in modules.items():
        p=Path(m.__file__).resolve(strict=True);files[k]={'path':str(p),'sha256':identity(p,p.parent)['sha256']}
    return {'ase':ase.__version__,'gensym':gensym.__version__.strip(),'spglib':spglib.__version__,'files':files}


def binding(rt):
    files=rt['files'];versions={k:rt[k] for k in ('ase','gensym','spglib')}
    if files.keys()!=COMPONENTS or not all(isinstance(v,str) and v for v in versions.values()) or any(not Path(f['path']).is_absolute() or not re.fullmatch('[a-f0-9]{64}',f['sha256']) for f in files.values()):raise ValueError('Incomplete layer generation runtime')
    return {**versions,'sha256':hashlib.sha256(json.dumps(rt,sort_keys=True,separators=(',',':')).encode()).hexdigest()}


def check(record,observed):
    bound=record['bound_invocation'];version=bound['version'];expected=version.get('magus_layer');setup=bound['owner']['kind']=='configuration' and 'activation_id' not in version
    if record['resources']['gpus']!=0 or (expected!=observed and not (expected is None and setup)):raise ValueError('Layer generator differs from tested CPU allocation')


def finish(root,record,rt,geometry,workers):
    from magus_cpu_output import publish
    actual=binding(rt);check(record,actual)
    if runtime()!=rt:raise ValueError('Layer generation runtime changed during the job')
    hashes=geometry['files'];snap={s['name']:s['sha256'] for s in record['snapshots']}
    if (snap!={k:hashes[k]['sha256'] for k in ('config.yaml','formula-pool.txt')} or geometry['pool']!='formula-pool.txt' or workers['pool']!=geometry['pool'] or workers['pool_sha256']!=snap['formula-pool.txt'] or workers['trajectory_sha256']!=hashes['gen.traj']['sha256'] or workers['run_id']!=record['id'] or len(geometry['frames'])!=workers['written']):raise ValueError('Layer pool, configuration, trajectory or process records differ from the reviewed job')
    publish(root/RUNTIME,json.dumps(rt,sort_keys=True).encode());return actual
