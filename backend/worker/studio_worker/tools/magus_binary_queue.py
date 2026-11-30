"""Bind the native binary search to the tested compute-node EMT/hull implementation and collect its reference sets."""
import hashlib
import json
from pathlib import Path
import re
import sys

RECIPE='magus-search-binary-emt'
RUNTIME='binary-runtime.json'
ARCHIVE='binary-hull-files.zip'
REPORT='binary-hull.json'
COMPONENTS={'emt','native_emt','fitness','phasediagram','qhull','native_search','native_population','observer'}


def runtime():
    import ase, numpy, scipy
    from ase.calculators import emt
    from magus import fitness,phasediagram
    from magus.calculators import emt as native_emt
    from magus.search import search as native_search
    from magus.populations import populations
    from scipy.spatial import _qhull
    import magus_binary_hull
    from magus_cpu_output import identity
    files={}
    for k,mod in [('emt',emt),('native_emt',native_emt),('fitness',fitness),('phasediagram',phasediagram),('qhull',_qhull),('native_search',native_search),('native_population',populations),('observer',magus_binary_hull)]:
        p=Path(mod.__file__).resolve(strict=True);files[k]={'path':str(p),'sha256':identity(p,p.parent)['sha256']}
    return {'ase':ase.__version__,'numpy':numpy.__version__,'scipy':scipy.__version__,'files':files}


def binding(rt):
    files=rt['files'];versions={k:rt[k] for k in ('ase','numpy','scipy')}
    if (files.keys()!=COMPONENTS or not all(isinstance(v,str) and v for v in versions.values()) or
        any(not Path(f['path']).is_absolute() or not re.fullmatch(r'[a-f0-9]{64}',f['sha256']) for f in files.values())):raise ValueError('Incomplete binary hull compute runtime')
    return {**versions,'sha256':hashlib.sha256(json.dumps(rt,sort_keys=True,separators=(',',':')).encode()).hexdigest()}


def allocation(root):
    path=root.parent/'.studio/run.json'
    if path.resolve(strict=True)!=path or not path.is_file() or path.stat().st_size>2*1024*1024:raise ValueError('Invalid binary search allocation')
    return json.loads(path.read_bytes())


def check(record,actual):
    bound=record['bound_invocation'];version=bound['version'];key=version.get('magus_binary_hull');kind=bound['owner']['kind']
    if record['resources']['gpus']!=0 or (key is None and (kind!='configuration' or 'activation_id' in version)) or (key is not None and actual!=key):raise ValueError('Binary search compute runtime differs from its tested allocation')


def archive(root,report,record):
    if __package__:from .magus_tblite_queue import _write_archive
    else:from magus_tblite_queue import _write_archive
    frozen={s['name']:s['sha256'] for s in record['snapshots']}
    if (report.get('mode')!='binary-emt-hull' or report.get('template')!='inputFold/EMT/emt.yaml' or frozen!={'config.yaml':report['config_sha256'],'formula-pool.txt':report['pool_sha256'],'inputFold/EMT/emt.yaml':report['template_sha256']}):raise ValueError('Binary search differs from frozen composition pool, template or configuration')
    names={'results/best.traj','binary-fitness.jsonl'}
    for n,g in enumerate(report['generations'],1):
        if g['generation']!=n:raise ValueError('Nonconsecutive binary search generations')
        names.update(f'results/{s}{n}.traj' for s in ('init','raw','gen','good','keep'));names.add(f'results/selection{n}.json')
    if not report['generations'] or names!=report['files'].keys():raise ValueError('Unexpected binary search evidence members')
    return _write_archive(root,ARCHIVE,{**frozen,**report['files'],REPORT:None,RUNTIME:None})


def run():
    import magus_binary_hull as hull
    root=Path.cwd();record=allocation(root);rt=runtime();check(record,binding(rt));hull.main()
    if runtime()!=rt:raise ValueError('Native binary search runtime changed during execution')
    with (root/RUNTIME).open('x') as out:json.dump(rt,out,sort_keys=True)

if __name__=='__main__':
    sys.path.insert(0,str(Path(__file__).resolve().parent));run()
