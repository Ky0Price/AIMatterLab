"""Create a new allocation from one confirmed, interrupted resource-private search."""
import json
from pathlib import Path

from studio_worker.compute.cluster import TRANSFER_TOTAL
from studio_worker.infrastructure.util import stable_file_snapshot
from .magus_restart import checkpoint
from .resource_tool_manifest import file_receipt
from .resource_tools import checked_folder

RECIPES = {'private.magus-search', 'private.magus-search-nep', 'private.magus-search-ml-nep', 'private.magus-search-vasp'}


def resume(service, parent, workspace):
    from .magus_resource_jobs import recheck, owned
    clusters = service.clusters
    project, profile = clusters.allowed(parent['project_id'], parent['cluster_id'])
    engine = parent['engine']
    if not owned(parent, workspace) or engine not in RECIPES or engine not in project['policy']['engines']:
        raise PermissionError('Select an authorized independent search; trainer state cannot be restarted here')
    if (parent['status'] not in ('cancelled', 'failed') or not parent.get('job_id') or
            not (parent.get('exit') or parent.get('identity_verified') and parent.get('scheduler_state') in ('FAILED','CANCELLED','EXIT','TIMEOUT','OUT_OF_MEMORY')) or
            (parent.get('execution_check') or {}).get('status') != 'passed'):
        raise ValueError('Confirm the original scheduler job has stopped after entering its allocation')
    if profile['version'] != parent['cluster_snapshot']['version']:
        raise ValueError('The scheduler profile differs from the interrupted allocation')
    clusters.validate_queue_snapshot(parent, project, profile)
    tool = recheck(service, parent)
    bound = parent['bound_invocation']; owner = bound['owner']
    if str(Path(__file__).with_name('magus_restart_log.py').resolve()) not in tool['version']['files']:
        raise ValueError('The original search activation has no reviewed restart support')
    if (project['policy'].get('max_seconds') is not None and (parent['max_seconds'] is None or parent['max_seconds'] > project['policy']['max_seconds'])):
        raise PermissionError('Original duration exceeds current project authorization')
    # One reviewable recovery per interruption. A second interruption belongs to the child, not this parent.
    key = 'magus-restart:' + parent['id']
    for prior in service.store.list('cluster-run'):
        if prior['project_id'] == project['id'] and prior['idempotency_key'] == key:
            if not owned(prior, workspace) or (prior.get('bound_invocation') or {}).get('owner',{}).get('restart',{}).get('parent_run') != parent['id']:
                raise ValueError('Conflicting restart identity')
            return clusters.run(prior['id'])
    folder = checked_folder(Path(bound['root']), clusters.remote_name(parent))
    submitted = folder/'.submission-receipt.json'
    if json.loads(stable_file_snapshot(submitted, include_bytes=True, max_bytes=4096)[1]) != {'id':parent['id'], 'nonce':parent['nonce'], 'job_id':parent['job_id']}:
        raise ValueError('The shared scheduler directory does not match the original submission')
    remote = checked_folder(folder, 'simulation')
    source_id = owner.get('restart',{}).get('source_run', parent['id'])
    original = clusters.raw(source_id)
    frozen = checked_folder(checked_folder(service.root/'cluster-runs', source_id), 'simulation')
    inputs = {}; remaining = TRANSFER_TOTAL
    for asset in original['snapshots']:
        name = asset['name']; path = frozen/name
        if path.resolve(strict=True) != path: raise ValueError('Original frozen search input was replaced')
        receipt = file_receipt(path, remaining)
        if receipt['sha256'] != asset['sha256'] or receipt['size'] != asset['size']:
            raise ValueError('Original frozen search input changed: '+name)
        inputs[name] = receipt; remaining -= receipt['size']
    state = checkpoint(remote, {'use_ml':engine == 'private.magus-search-ml-nep'}, inputs, limit=remaining)
    for name, sha in state['files'].items():
        receipt = file_receipt(remote/name, remaining)
        if receipt['path'] != str(remote/name) or receipt['sha256'] != sha:
            raise ValueError('Parent checkpoint changed while creating a draft: '+name)
        inputs[name] = receipt; remaining -= receipt['size']
    state.update(parent_run=parent['id'], parent_job_id=parent['job_id'], source_run=source_id)
    allocation = {k:parent['resources'][k] for k in ('cpus','gpus','memory_mb')}
    if parent.get('queue_target_snapshot'): allocation['queue_target_id'] = parent['queue_target_snapshot']['id']
    spec = {k:parent[k] for k in ('engine','project_id','cluster_id','parameters','max_seconds')}
    spec['max_seconds'] = parent.get('user_max_seconds', parent['max_seconds'])
    spec.update(resources=allocation, name=original['name'][:110]+' → restart', idempotency_key=key)
    return clusters.prepare_bound(spec, argv=[*tool['argv'],'--restart',parent['id']], version=tool['version'],
                                  inputs=inputs, output_root=bound['root'], owner={**owner,'restart':state})
