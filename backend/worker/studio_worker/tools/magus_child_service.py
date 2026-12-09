"""Scheduler-owner reconciliation for reviewed native MAGUS search generation children."""
import json
import math
from pathlib import Path
import re

from .magus_child_handoff import _directory, _read, _publish, deliver
from .magus_search_chunks import CHUNK, REQUEST, sha
from .resource_tool_manifest import file_receipt, fingerprint
from .resource_tools import checked_folder

ENTRY = str(Path(__file__).with_name('magus_queue.py').resolve())
DRIVER = str(Path(__file__).with_name('magus_search_chunks.py').resolve())
MODES = {'search-queue','search-queue-ml-nep','search-queue-train-nep'}
LIVE = {'queued','running','unknown'}


def plan(values):
    f,b = values['fanout'],values['max_children']
    if type(f) is not int or type(b) is not int or not 1 <= f <= 8 or not f <= b <= 128:
        raise ValueError('Choose 1–8 concurrent generation children and an overall limit between fanout and 128')
    return {'fanout':f,'max_children':b}


def parent_plan(run):
    bound=run.get('bound_invocation') or {};cmd=run.get('command',[]);owner=bound.get('owner',{})
    if len(cmd)!=5 or cmd[1]!=ENTRY or cmd[2] not in MODES or bound['version'].get('tool_executable')!=ENTRY or owner.get('kind') not in ('configuration','magus-job'):
        return None
    if DRIVER not in bound['files'] or any(not re.fullmatch('[0-9]{1,3}',x) for x in cmd[3:]):
        raise ValueError('Missing reviewed child driver or job limits')
    return plan(dict(zip(('fanout','max_children'),map(int,cmd[3:]))))


def owner(run):return (run.get('bound_invocation') or {}).get('owner',{})


def children(service,pid):
    return [r for r in service.store.list('cluster-run') if owner(r).get('kind')=='magus-generation-child' and owner(r).get('parent')==pid]


def authorize(service,parent):
    from .magus_resource_jobs import recheck,builtin
    from .resource_tools import ResourceTools,SETUP,verified_workspace
    from .magus_queue_recipes import recipes
    cl=service.clusters;bound=parent['bound_invocation'];own=owner(parent)
    if (not service.ssh_service_mode or not parent_plan(parent) or parent['status']!='running' or
            parent.get('cancel_requested') or not parent.get('identity_verified') or not parent.get('job_id')):
        raise PermissionError('No confirmed running parent allocation for new MAGUS children')
    project,profile=cl.allowed(parent['project_id'],parent['cluster_id'])
    if (project.get('authoring_only') or parent['engine'] not in project['policy']['engines'] or
            (project['policy'].get('max_seconds') is not None and (parent['max_seconds'] is None or parent['max_seconds'] > project['policy']['max_seconds'])) or profile['version']!=parent['cluster_snapshot']['version']):
        raise PermissionError('Original search grant or queue changed')
    cl.validate_queue_snapshot(parent,project,profile)
    if own['kind']=='magus-job':
        if parent['engine']!='private.magus-'+parent['command'][2]:raise PermissionError('Only a dedicated tested MAGUS search may submit children')
        recheck(service,parent)
    else:
        tools=ResourceTools(service);row=service.store.get(SETUP,own['id']);tools._check_plan(row)
        ws=verified_workspace(service,row['resource_id'],row['workspace_id']);definitions={r['id']:r for r in recipes(Path(ws['root'])/'workfile')}
        if (row.get('test',{}).get('run_id')!=parent['id'] or row['status'] not in ('testing','unknown') or
                row.get('version')!=bound['version'] or row['manifest']['id']!='magus-'+parent['command'][2] or not builtin(row,definitions)):
            raise PermissionError('Unreviewed setup cannot authorize generation children')
    return project


def validate_child(service,child):
    own=owner(child);p=service.clusters.raw(own['parent']);authorize(service,p)
    if (not CHUNK.fullmatch(own['chunk']) or own['parent_job']!=p['job_id'] or
            any(child[k]!=p[k] for k in ('project_id','engine','cluster_id','max_seconds')) or
            child['resources']!={**p['resources'],'cpus':1,'gpus':0} or
            child['command']!=[p['command'][0],'-IB',DRIVER,'generation-child'] or
            child['bound_invocation']['root']!=p['bound_invocation']['root'] or
            child['bound_invocation']['version']!=child_version(p) or child.get('queue_target_snapshot')!=p.get('queue_target_snapshot')):
        raise PermissionError('Child differs from the parent allocation or fixed program')
    family=children(service,p['id']);budget=parent_plan(p)
    if len(family)>budget['max_children'] or len([c for c in family if c['status'] in LIVE])>=budget['fanout']:
        raise PermissionError('Search generation allocation limit reached')


def child_version(parent):
    v=dict(parent['bound_invocation']['version']);v.pop('magus_trainer',None)  # CPU child never receives the trainer environment or GPU assignment.
    return {**v,'tool_executable':DRIVER,'tool_executable_sha256':v['files'][DRIVER]}


def load_request(parent,sequence):
    root=Path(parent['remote_directory'])/'simulation'
    try:
        with _directory(root/'generation-requests') as index:
            rel=json.loads(_read(index,f'{sequence:04d}.json',256))
    except FileNotFoundError:
        return None  # Publication of the next indexed request is atomic.
    if not isinstance(rel,str) or not CHUNK.fullmatch(rel) or ('/mlpool' in rel and parent['command'][2]!='search-queue-train-nep') or int(rel[-4:])>=parent_plan(parent)['fanout']:
        raise ValueError('Invalid native generation request location')
    with _directory(root/rel) as fd:
        raw=_read(fd,REQUEST,8192);setup=_read(fd,'setup.yaml',16384)
    spec=json.loads(raw)
    if not isinstance(spec,dict):raise ValueError('Expected a typed generation request')
    with _directory(root) as fd:pool=_read(fd,'formula_pool',1024*1024)
    cfg=next(a for a in parent['snapshots'] if a['name']=='config.yaml')
    state=spec.get('generator_state',{});fmt=spec.get('format_filter');size=spec.get('local_chunk_size')
    if (set(spec)!={'parent','chunk','setup_sha256','config_sha256','pool_sha256','number','num_workers','local_chunk_size','format_filter','generator_state'} or
            spec['parent']!=parent['id'] or spec['chunk']!=rel or spec['setup_sha256']!=sha(setup) or
            spec['pool_sha256']!=sha(pool) or spec['config_sha256']!=cfg['sha256'] or type(spec['num_workers']) is not int or spec['num_workers']!=1 or
            type(spec['number']) is not int or not 1<=spec['number']<=128 or set(state)!={'volume_ratio'} or
            type(state['volume_ratio']) not in (int,float) or not math.isfinite(state['volume_ratio']) or state['volume_ratio']<=0 or
            size is not None and (type(size) is not int or not 1<=size<=128) or
            fmt is not None and (not isinstance(fmt,list) or not 1<=len(fmt)<=32 or any(type(x) is not int or x not in (0,1) for x in fmt))):
        raise ValueError('Invalid generation scalars, source or frozen configuration')
    # Stage bytes read via directory descriptors into service-owned storage, outside the compute writer's grant.
    stage=checked_folder(Path(parent['directory']),'generation-inputs',create=True)
    stage=checked_folder(stage,f'{sequence:04d}',create=True)
    with _directory(stage) as fd:
        _publish(fd,REQUEST,raw);_publish(fd,'formula_pool',pool)
    inputs={n:file_receipt(stage/n) for n in (REQUEST,'formula_pool')}
    inputs['config.yaml']={'sha256':cfg['sha256'],'size':cfg['size'],'path':str(Path(parent['directory'])/'simulation/config.yaml')}
    return rel,inputs


def prepare(service,parent,sequence):
    pending=load_request(parent,sequence)
    if pending is None:return None
    authorize(service,parent);rel,inputs=pending
    bound=parent['bound_invocation'];resources={'memory_mb':parent['resources']['memory_mb'],'gpus':0,'cpus':1}
    if parent['resources'].get('qos'):resources['qos']=parent['resources']['qos']
    if parent.get('queue_target_snapshot'):resources['queue_target_id']=parent['queue_target_snapshot']['id']
    spec={k:parent[k] for k in ('project_id','cluster_id','max_seconds','engine')}
    spec['max_seconds'] = parent.get('user_max_seconds', parent['max_seconds'])
    spec.update(name='MAGUS '+rel,resources=resources,parameters={},idempotency_key='magus-child:'+fingerprint([parent['id'],rel]))
    return service.clusters.prepare_bound(spec,argv=[parent['command'][0],'-IB',DRIVER,'generation-child'],version=child_version(parent),inputs=inputs,output_root=Path(bound['root']),owner={'kind':'magus-generation-child','parent':parent['id'],'parent_job':parent['job_id'],'chunk':rel,'sequence':sequence})


def reconcile(service,parent):
    """Unknown submissions keep their original row. No client-supplied child IDs, commands or paths."""
    cl=service.clusters;budget=parent_plan(parent);family=children(service,parent['id'])
    if not budget:return
    if parent.get('cancel_requested') or parent['status'] in ('failed','cancelled','succeeded'):
        for child in family:
            if child['status'] in ('queued','running') and child.get('identity_verified') and not child.get('cancel_requested'):
                cl.cancel(child['id'],require_known=True)
        return
    if parent['status']!='running' or not parent.get('identity_verified'):return
    authorize(service,parent)
    for child in family:
        if child['status']=='succeeded' and not child.get('magus_delivered'):
            deliver(parent,child);cl.merge(child['id'],magus_delivered=True)
        elif child['status'] in ('failed','cancelled'):
            root=Path(parent['remote_directory'])/'simulation'/owner(child)['chunk']
            with _directory(root) as fd:_publish(fd,'generation-child.json',b'{"status":"failed"}')
            return
    known={owner(c)['sequence']:c for c in family};live=sum(c['status'] in LIVE for c in family)
    for seq in range(1,budget['max_children']+1):
        if live>=budget['fanout']:break
        child=known.get(seq)
        if not child:
            child=prepare(service,parent,seq)
            if child is None:break
        if child['status'] not in ('draft','ready') or child.get('submit_attempted'):continue
        cl.submit(child['id'],magus_owner=cl._magus_child_token);live+=1


def tick(service):
    if not service.ssh_service_mode:return
    runs=service.store.list('cluster-run');live_parents={owner(c).get('parent') for c in runs if owner(c).get('kind')=='magus-generation-child' and c['status'] in LIVE}
    for parent in runs:
        if parent['status'] not in LIVE and parent['id'] not in live_parents:continue
        try:
            if parent_plan(parent):
                reconcile(service,parent)
                if parent.get('generation_issue'):service.clusters.merge(parent['id'],generation_issue=None)
        except (OSError,ValueError,PermissionError,KeyError,TypeError) as exc:
            why=str(exc)[:300]
            if why!=parent.get('generation_issue'):service.clusters.merge(parent['id'],generation_issue=why)
