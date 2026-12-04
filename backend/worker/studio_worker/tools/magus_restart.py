"""Freeze the native interrupted-search boundary in a new run; never repair a parent log."""
import json
from pathlib import Path
import re

from studio_worker.infrastructure.util import stable_file_snapshot

from .magus_restart_log import LOG_LIMIT, generation, continued, log_bytes

TOTAL_LIMIT=512*1024*1024


def checkpoint(root,params,original,*,limit=TOTAL_LIMIT):
    """Read only named native artifacts. A partially written current generation is not inherited."""
    if root.resolve()!=root:raise ValueError('Linked MAGUS parent results refused')
    manifest={};sizes=0;budget=min(TOTAL_LIMIT,limit)
    def snap(name,limit,want=False):
        nonlocal sizes
        p=root/name
        if p.resolve()!=p or not p.is_file():raise ValueError('Required MAGUS checkpoint file unavailable: '+name)
        value=stable_file_snapshot(p,max_bytes=min(limit,budget-sizes),include_bytes=want)
        record,data=value if want else (value,None)
        sizes+=record['size'];manifest[name]=record['sha256'];return data
    log=snap('log.txt',LOG_LIMIT,True);gen,ratio=generation(log);d=root/'results'
    if (d/f'good{gen}.traj').exists() or (d/f'keep{gen}.traj').exists():raise ValueError('Native global populations may already include the interrupted generation')
    if d.resolve()!=d or not d.is_dir():raise ValueError('Missing or linked search checkpoint directory')
    for item in d.iterdir():
        m=re.fullmatch(r'(?:selection|gen|keep|good|raw|init|mlraw|mlgen)([0-9]+)\.(?:traj|json)',item.name)
        if m and int(m[1])>gen:raise ValueError('Parent search history extends beyond the logged restart generation')
    latest=d/f'selection{gen}.json'
    if latest.exists():
        if latest.resolve()!=latest or not latest.is_file():raise ValueError('Invalid interrupted selection record')
        current=json.loads(stable_file_snapshot(latest,include_bytes=True,max_bytes=8*1024*1024)[1]);
        if not isinstance(current,dict) or current.get('generation')!=gen or current.get('complete') is not False:raise ValueError('Last logged generation is complete or ambiguous; not an interrupted checkpoint')
    for n in range(1,gen):
        name=f'results/selection{n}.json';row=json.loads(snap(name,8*1024*1024,True))
        if not isinstance(row,dict) or row.get('generation')!=n or row.get('complete') is not True:raise ValueError('Incomplete prior MAGUS selection: '+name)
        stages=['init','gen','keep','good']+(['mlraw','mlgen'] if params.get('use_ml') else ['raw'])
        for stage in stages:snap(f'results/{stage}{n}.traj',128*1024*1024)
    for name in ('results/best.traj','results/good.traj'):snap(name,128*1024*1024)
    if manifest['results/good.traj']!=manifest[f'results/good{gen-1}.traj']:raise ValueError('Global good population differs from the last complete generation')
    pool=('results/search_formula_pool','results/search_formula_pool.json')
    if any((root/f).exists() for f in pool) or 'formula-pool.txt' in original:
        if 'formula-pool.txt' not in original:raise ValueError('Unexpected composition pool in parent run')
        for f in pool:snap(f,1024*1024)
    return {'generation':gen,'volume_ratio':ratio,'files':manifest,'checkpoint_bytes':sizes}


def resume(service,parent,request):
    from . import magus_adapter as magus
    if set(request)!={'idempotency_key'} or not isinstance(request['idempotency_key'],str) or not 1<=len(request['idempotency_key'])<=128:raise ValueError('Resume the original MAGUS input and checkpoint; supply only a new attempt key')
    key=request['idempotency_key']
    with service.store.lock:
        _,environment=service.authorize(parent)
        old=service.store.by_key(parent['project_id'],key)
        if old:
            if old.get('magus_restart',{}).get('parent_run')!=parent['id'] or old.get('revision_of'):raise ValueError('Attempt key already belongs to another run')
            return old
        if parent['status'] not in ('failed','cancelled') or not parent.get('exit') or parent.get('superseded_by'):raise ValueError('Select an interrupted MAGUS search with a terminal process receipt')
        if any(n.endswith('/pw.relax') for n in parent.get('inputs',{})):raise ValueError('QE search restart requires its per-generation external calculation records; start a separate fresh search')
        if parent.get('parameters',{}).get('kim_model'):raise ValueError('KIM search restart needs the original per-generation optimizer histories; start a fresh search')
        if parent.get('parameters',{}).get('stage_chain'):raise ValueError('Staged search restart requires the per-stage history; prepare a fresh staged search')
        if parent.get('parameters',{}).get('binary_hull'):raise ValueError('Binary hull continuation needs the original per-generation fitness reference sets; start a fresh search')
        if parent.get('studio_workflow_binding') or any(parent.get('parameters',{}).get(k) for k in ('train_nep','use_parallel','use_smfr')):raise ValueError('Independent restart does not restore workflow, PaMagus, SMFR or trainer state')
        if environment!=parent['environment_snapshot'] or environment['magus_source']['source_commit']!=magus.utilities.PIN:raise ValueError('Restart must use the original fixed MAGUS environment')
        magus.verify_runtime(parent)
        folder=Path(parent['directory']);work=folder/'results';inputs={};expected={}
        for item in parent['snapshots']:
            name=item['name']
            if name=='log.txt' or name.startswith('results/'):continue # On a repeated interruption use the latest checkpoint, not the grandparent's.
            inputs[name]=str(folder/'simulation'/name);expected[name]=item['sha256']
        state=checkpoint(work,parent.get('parameters',{}),inputs)
        inputs.update({name:str(work/name) for name in state['files']});expected.update(state['files'])
        spec={k:parent[k] for k in ('project_id','environment_id','engine','gpu','max_seconds')};spec.update(parent_run=parent['id'],inputs=inputs,parameters=parent.get('parameters',{}),name=parent['name']+' → restart',idempotency_key=key)
        if 'local_resources' in parent:spec['local_resources']=parent['local_resources']
        return service.prepare(spec,_magus_restart=({'parent_run':parent['id'],**state},expected))


def completed(run,directory,observation):
    state = run['magus_restart']
    old = log_bytes(Path(run['directory'])/'simulation'/'log.txt')
    return continued(state, old, log_bytes(directory/'log.txt'), observation,
                     lambda name: stable_file_snapshot(directory/name)['sha256'])
