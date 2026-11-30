"""Compute-node evidence for project-bound molecular crystal generation. No scientific imports on the login service."""
import hashlib
import json
from pathlib import Path
import re

OP='generate-molecular-pool'
RECIPE='magus-'+OP
RUNTIME='molecular-runtime.json'
BLOCKS=('blocks/block-1.xyz','blocks/block-2.xyz')
VERSIONS=('ase','gensym','spglib','networkx','scipy')
COMPONENTS={'native_generator','gensym_extension','gensym_random','spglib_extension','graph_matcher','ase_neighbours','ase_xyz','geometry','pool'}


def runtime():
    import inspect
    import ase,gensym,networkx,scipy,spglib
    from ase.io import extxyz
    from ase import neighborlist
    from gensym import gensym as extension,random as gensym_random
    from magus.generators import random
    from networkx.algorithms.isomorphism import GraphMatcher
    from spglib import _spglib
    import magus_molecular_generate as geometry,magus_molecular_pool as pool
    from magus_cpu_output import identity
    modules={'native_generator':random,'gensym_extension':extension,'gensym_random':gensym_random,'spglib_extension':_spglib,'graph_matcher':inspect.getmodule(GraphMatcher),'ase_neighbours':neighborlist,'ase_xyz':extxyz,'geometry':geometry,'pool':pool}
    files={}
    for key,module in modules.items():
        path=Path(module.__file__).resolve(strict=True);files[key]={'path':str(path),'sha256':identity(path,path.parent)['sha256']}
    return {'files':files,**{m.__name__:m.__version__.strip() for m in (ase,gensym,spglib,networkx,scipy)}}


def binding(rt):
    files=rt['files'];versions={k:rt[k] for k in VERSIONS}
    if files.keys()!=COMPONENTS or not all(isinstance(v,str) and v for v in versions.values()) or any(not Path(f['path']).is_absolute() or not re.fullmatch('[a-f0-9]{64}',f['sha256']) for f in files.values()):raise ValueError('Incomplete molecular generation runtime')
    return {**versions,'sha256':hashlib.sha256(json.dumps(rt,sort_keys=True,separators=(',',':')).encode()).hexdigest()}


def check(record,observed):
    bound=record['bound_invocation'];version=bound['version'];expected=version.get('magus_molecular');setup=bound['owner']['kind']=='configuration' and 'activation_id' not in version
    if record['resources']['gpus']!=0 or not (observed==expected or (setup and expected is None)):raise ValueError('Molecular generator differs from tested CPU allocation')


def finish(root,record,rt,geometry,workers):
    from magus_cpu_output import publish
    actual=binding(rt);check(record,actual)
    if runtime()!=rt:raise ValueError('Molecular generation runtime changed during the job')
    hashes=geometry['files'];snap={s['name']:s['sha256'] for s in record['snapshots']};names={b['name'] for b in geometry['blocks']}
    if names!=set(BLOCKS) or set(snap)!={*BLOCKS,'config.yaml','formula-pool.txt'} or any(hashes[n]['sha256']!=h for n,h in snap.items()) or any(b['sha256']!=snap[b['name']] for b in geometry['blocks']):raise ValueError('Molecular blocks, pool or configuration differ from the project inputs')
    if geometry['pool']!='formula-pool.txt' or workers['pool']!=geometry['pool'] or workers['pool_sha256']!=snap[geometry['pool']] or workers['trajectory_sha256']!=hashes['gen.traj']['sha256'] or len(geometry['frames'])!=workers['written'] or workers['run_id']!=record['id']:raise ValueError('Different molecular trajectory or generation process records')
    if record['bound_invocation']['owner']['kind']=='configuration' and not all(f['verified'] for f in geometry['frames']):raise ValueError('Unconfirmed molecular geometry in configuration test: '+str([(f['frame'],f.get('reason')) for f in geometry['frames'] if not f['verified']][:12]))
    publish(root/RUNTIME,json.dumps(rt,sort_keys=True).encode());return actual
