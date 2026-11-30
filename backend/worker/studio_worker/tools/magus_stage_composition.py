"""Explicit formula-unit pools for serial staged bulk searches. Selection stays native."""
from collections import Counter
import json
import math

POOL='formula-pool.txt'
REPORT='stage-composition.json'
ARCHIVE='stage-populations.zip'
SAVED='results/search_formula_pool'
METADATA=SAVED+'.json'
FIELDS={'full_ele','ele_size','min_n_formula','max_n_formula','max_ratio','Fitness'}


def composition(cfg):
    kind=cfg.get('formulaType','fix');symbols=cfg['symbols'];units=cfg.get('formula');units=[units] if kind=='fix' else units
    if kind not in ('fix','var') or not isinstance(units,list) or not 1<=len(units)<=12 or any(not isinstance(u,list) or len(u)!=len(symbols) or any(type(v) is not int or v<0 for v in u) or not any(u) for u in units):raise ValueError('Use an elemental formula vector for fix or a matrix of formula units for var (up to 12 units for native subset enumeration)')
    low,high=cfg.get('min_n_atoms'),cfg.get('max_n_atoms');full=cfg.get('full_ele',True);boundary=cfg.get('ele_size',0);ratio=cfg.get('max_ratio',1000)
    if type(low) is not int or type(high) is not int or not 1<=low<=high<=256:raise ValueError('Supply the native lower and upper atom counts (1–256)')
    if type(full) is not bool or type(boundary) is not int or not 0<=boundary<=128 or full and boundary or kind=='fix' and boundary:raise ValueError('Boundary populations need formulaType: var and full_ele: false')
    if type(ratio) not in (float,int) or not math.isfinite(ratio) or ratio<=0:raise ValueError('Use a positive finite formula-unit ratio')
    for k in ('min_n_formula','max_n_formula'):
        if k in cfg and (not isinstance(cfg[k],list) or len(cfg[k])!=len(units) or any(type(v) is not int or v<0 for v in cfg[k])):raise ValueError('Supply one nonnegative count bound per formula unit')
    if __package__:from .magus_search_fitness import declaration
    else:from magus_search_fitness import declaration
    fitness=declaration(cfg)['objectives']
    if boundary and (2**len(units)-2)*boundary+cfg.get('popSize',0)>1000:raise ValueError('The requested boundary populations exceed the 1000-frame trajectory budget')
    return {'formula_type':kind,'symbols':symbols,'units':units,'fitness':fitness}


def pool(root,cfg):
    from magus.formula_pool import read_pool,validate_pool,pool_hash
    path=root/POOL
    if path.resolve(strict=True)!=path or not path.is_file() or path.stat().st_size>1<<20:raise ValueError('Bind a project composition pool up to 1 MiB')
    plan=composition(cfg);units=plan['units'];rows=read_pool(path,len(units),max_rows=10000)
    validate_pool(rows,[sum(u) for u in units],cfg['min_n_atoms'],cfg['max_n_atoms'],cfg.get('min_n_formula'),cfg.get('max_n_formula'),cfg.get('full_ele',True),cfg.get('max_ratio',1000))
    compositions={tuple(sum(n*u[i] for n,u in zip(r,units)) for i in range(len(plan['symbols']))) for r in rows}
    return {**plan,'pool_rows':len(rows),'distinct_element_counts':len(compositions),'canonical_sha256':pool_hash(rows)},compositions


def observe(root,checked,*,create):
    from ase.io.trajectory import Trajectory
    from magus.formula_pool import read_pool,pool_hash
    from magus_cpu_input import mapping
    from magus_cpu_output import identity,inspect_trajectory,publish
    from magus_tblite_queue import _write_archive
    from magus_search_fitness import KEYS
    cfg=mapping(root/'config.yaml',None);spec,allowed=pool(root,cfg)
    if spec!=checked['composition'] or identity(root/POOL,root)['sha256']!=checked['inputs'][POOL]:raise ValueError('The stage composition pool changed')
    files={};metadata={};summary=[];end=cfg['numGen'];source=checked['inputs'][POOL];total=(root/POOL).stat().st_size
    def record(n):
        nonlocal total
        v=identity(root/n,root);total+=v['size']
        if total>128<<20:raise ValueError('Native populations exceed the 128 MiB archive budget')
        files[n]=v['sha256'];metadata[n]=v
    record(SAVED);record(METADATA)
    if (root/METADATA).stat().st_size>16384:raise ValueError('Oversized native composition metadata')
    meta=json.loads((root/METADATA).read_bytes());canon=spec['canonical_sha256']
    if (meta.get('source')!=str(root/POOL) or meta.get('rows')!=spec['pool_rows'] or meta.get('columns')!=len(spec['units']) or meta.get('sha256')!=canon or pool_hash(read_pool(root/SAVED,len(spec['units']),max_rows=10000))!=canon):raise ValueError('The native saved pool differs from the supplied formula units')
    for n in range(1,end+1):
        gen=f'results/gen{n}.traj';good=f'results/good{n}.traj';selection=f'results/selection{n}.json'
        for f in (gen,good,selection):record(f)
        if (root/selection).stat().st_size>8<<20:raise ValueError('Oversized native selection log')
        result=json.loads((root/selection).read_bytes())
        if result.get('generation')!=n or result.get('complete') is not True:raise ValueError('Missing completed native selection record')
        hg=bool(checked.get('ga',{}).get('hg_detector'))
        curr=inspect_trajectory(root/gen,root,calculated=True,host_guest=hg);selected=inspect_trajectory(root/good,root,calculated=True,host_guest=hg);hist=Counter()
        for f in (gen,good):
            with Trajectory(root/f,'r') as frames:
                for a in frames:
                    by_element=Counter(a.get_chemical_symbols());counts=tuple(by_element[s] for s in spec['symbols'])
                    if sum(counts)!=len(a) or counts not in allowed:raise ValueError('Native population contains an elemental composition outside the frozen pool')
                    if f!=good:continue
                    if not all(math.isfinite(float(a.info['fitness'][KEYS[key]])) for key in spec['fitness']):raise ValueError('Missing native selection fitness')
                    hist[counts]+=1
        summary.append({'generation':n,'current_frames':curr,'good_frames':selected,'distinct_good_compositions':len(hist)})
    last=f'results/gen{end}.traj';log=root/'log.txt'
    if log.resolve()!=log or not 0<log.stat().st_size<=16<<20:raise ValueError('Missing native search log')
    with log.open('rb') as f:
        f.seek(max(0,log.stat().st_size-65536));normal=b'Maximum number of generation reached' in f.read()
    if not normal:raise ValueError('Native search has no generation-limit completion marker')
    if create:_write_archive(root,ARCHIVE,{POOL:source,**files})
    archive=identity(root/ARCHIVE,root);artifacts={SAVED:metadata[SAVED],METADATA:metadata[METADATA],last:metadata[last],'log.txt':identity(log,root),ARCHIVE:archive}
    report={**spec,'inputs':checked['inputs'],'source_sha256':source,'config_sha256':checked['inputs']['config.yaml'],'archive_sha256':archive['sha256'],'final_sha256':files[last],'generations':summary,'last_good_compositions':[{'counts':list(c),'frames':k} for c,k in sorted(hist.items())]}
    # Bind the archive to these exact stage populations even when re-reading the completed local run.
    from zipfile import ZipFile
    with ZipFile(root/ARCHIVE) as z:
        if z.getinfo('files.json').file_size>1<<20 or json.loads(z.read('files.json'))!={POOL:source,**files}:raise ValueError('Archived native populations differ from the search outputs')
    publish(root/REPORT,json.dumps(report,sort_keys=True,allow_nan=False).encode());artifacts[REPORT]=identity(root/REPORT,root)
    index='search-results.json';publish(root/index,json.dumps({'generations':end,'files':metadata,'archive':archive},sort_keys=True).encode());artifacts[index]=identity(root/index,root)
    return {'status':'passed','path':last,'frames':summary[-1]['current_frames'],'artifacts':artifacts,'stage_composition':report}
