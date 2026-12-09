"""Bind one workflow graph to the scheduler on its authenticated SSH resource."""
from pathlib import Path
from studio_worker.compute.ssh_service import assert_binding
from studio_worker.compute.bound_cluster import private_engine
from studio_worker.compute.cluster import queue_dispatch_identity, queue_walltime
from studio_worker.tools.package_contract import sha, encoded
from studio_worker.workspace.layout import directory
from studio_worker.workspace.roadmap_outputs import collect_outputs


class MissingTools(ValueError):
    def __init__(self, steps, verified_steps=()):
        self.steps = steps
        self.verified_steps = verified_steps
        super().__init__('Configure the tools used by these steps on this resource')


def cluster_target(service, target, engine, selected, *, legacy_policy_digest=False):
    cluster_id = target['cluster_id']
    project, profile = service.clusters.allowed(target['project_id'], cluster_id)
    if profile.get('transport_kind') != 'ssh-service-local':
        raise PermissionError('Select a scheduler registered on the original job service')
    assert_binding(service, profile)
    if project.get('authoring_only') or engine not in project['policy']['engines'] :
        raise PermissionError('Project authorization does not cover this tool or duration')
    resources = dict(target['resources'])
    if selected:
        resources.pop('queue', None)
        resources.pop('account', None)
        resources['queue_target_id'] = selected
    effective, _, _ = queue_walltime(project, profile, target['max_seconds'], resources.get('queue_target_id'))
    resolved, allocation, queue, policy = service.clusters.select_queue_target(project, profile, {
        'resources':resources, 'engine':engine, 'max_seconds':effective})
    env_id = queue['id'] if queue else 'cluster:' + cluster_id
    node_target = {'project_id':project['id'], 'cluster_id':cluster_id, 'resources':allocation,
                   'profile_version':profile['version'], 'max_seconds':target['max_seconds'],
                   'gpu':target['gpu'], 'queue_policy_sha256':sha(encoded(policy if legacy_policy_digest else queue_dispatch_identity(queue, policy))),
                   'queue_activation_sha256':sha(encoded(resolved.get('activation', '')))}
    return node_target, {**resolved['environment'], 'id':env_id}


def declared_tool(service, engine, parameters, env_id, target, *, activation_id=None, registered_function=None):
    if not private_engine(engine):
        return None
    from studio_worker.tools.resource_tools import resolve_invocation
    resources = target['resources']
    return resolve_invocation(service, engine, parameters, project_id=target['project_id'],
                              environment_id=env_id, cluster_id=target['cluster_id'],
                              queue=resources.get('queue'), queue_target_id=resources.get('queue_target_id'),
                              activation_id=activation_id, registered_function=registered_function)


def installation_available(service, target, engine, selected):
    _, profile = service.clusters.allowed(target['project_id'],target['cluster_id'])
    assert_binding(service, profile)
    environment_id = selected or target['resources'].get('queue_target_id')
    selectors = {'queue_target_id': environment_id} if environment_id else {}
    if 'queue_targets' not in profile:
        environment_id = 'cluster:' + profile['id']
        selectors = {'queue':target['resources'].get('queue', profile.get('queue'))}
    try:
        return declared_tool(service,engine,None,environment_id,{**target, 'resources':selectors}) is not None
    except (FileNotFoundError, ValueError):
        return False


def execution_root(service, state):
    workspace = state['workspace_receipt']
    from studio_worker.workspace.resource_workspace import verified_session_directory
    base = verified_session_directory(service, workspace, provider=workspace['provider'], thread_id=workspace['thread_id'])
    return directory(base, 'runs/' + state['id'])


def check_target(service, snapshot, node, *, original_queue_policy=None):
    from studio_worker.workspace.roadmap_execution import check_input_authorization
    from studio_worker.workspace.roadmap_invocation import verify_native_invocation, verify_resource_invocation
    legacy = 'dispatch_authorization_schema' not in snapshot
    target, env = cluster_target(service, snapshot['target'], node['tool'],
                                 node['target']['resources'].get('queue_target_id'))
    project = service.store.get('project', target['project_id'])
    check_input_authorization(service, snapshot, node, project)
    if legacy and target['resources'].get('queue_target_id'):
        profile = service.store.get('cluster', target['cluster_id'])
        selected = next(entry for entry in profile['queue_targets'] if entry['id'] == target['resources']['queue_target_id'])
        if selected['usage_class'] == 'paid':
            frozen_digest = node['target']['queue_policy_sha256']
            if (original_queue_policy is not None and sha(encoded(original_queue_policy)) == frozen_digest
                    and sha(encoded(queue_dispatch_identity(selected, original_queue_policy))) == target['queue_policy_sha256']):
                target['queue_policy_sha256'] = frozen_digest
            else:
                # A pending historical step retains only the full hash of paid terms.
                target, env = cluster_target(service, snapshot['target'], node['tool'], selected['id'], legacy_policy_digest=True)
        else:
            target['queue_policy_sha256'] = node['target']['queue_policy_sha256']
    if target != node['target'] or env != node['environment']:
        raise ValueError('The confirmed allocation, environment or queue terms changed')
    if private_engine(node['tool']):
        verify_resource_invocation(service, node, env)
    else:
        verify_native_invocation(node, env)


def check_exit(run):
    receipt = run.get('exit') or {}
    if (run['status'] != 'succeeded' or not run.get('job_id') or not run.get('submit_attempted')
            or receipt.get('nonce') != run['nonce'] or type(receipt.get('exit_code')) is not int or receipt['exit_code'] != 0):
        raise ValueError('The original scheduler job and its successful exit receipt are required')
    if (run.get('execution_check') or {}).get('status') != 'passed':
        raise ValueError('Tool and inputs must pass validation in the original compute allocation')


def collect(state, node, active, run):
    check_exit(run)
    collect_outputs(state, node, active, run, Path(run['remote_directory']) / 'simulation')


def _bound_walltime_matches(target, run, *, project=None):
    # target.max_seconds is the original request; allocation.seconds is the
    # resolved cap frozen in the graph. The run's max_seconds is the latter.
    if 'max_seconds' not in target or 'max_seconds' not in run:
        return False
    requested = target['max_seconds']
    # A pre-provenance snapshot without a separately resolved cap can only
    # establish the exact original requested cap (the former equality check).
    has_effective = 'seconds' in target['resources']
    effective = target['resources'].get('seconds', requested)
    actual = run['max_seconds']
    if any(value is not None and (type(value) is not int or value < 1) for value in (requested, effective, actual)):
        return False
    if actual != effective or requested is not None and requested != effective:
        return False

    provenance = ('user_max_seconds', 'site_max_seconds', 'walltime_source')
    if not any(key in run for key in provenance):
        # Records accepted by the old bound check had identical requested and
        # resolved caps. Keep reading them without inventing a scheduler source;
        # a split request/cap cannot lose its provenance and masquerade as one.
        return requested == effective
    if not has_effective or not all(key in run for key in provenance):
        return False
    declared, site, source = (run[key] for key in provenance)
    if type(declared) is not type(requested) or declared != requested:
        return False
    profile = run['cluster_snapshot']
    identifier = target['resources'].get('queue_target_id')
    registered = [row for row in profile.get('queue_targets', []) if row['id'] == identifier]
    if identifier is not None and (len(registered) != 1 or run.get('queue_target_snapshot') != registered[0]
                                   or profile.get('limits') != registered[0]['limits']):
        return False

    # For execution_limit the frozen allocation is the original project cap
    # that won the comparison. For other sources it is not possible (or
    # necessary) to reconstruct the exact project cap from a run. Replay the
    # source comparison from the captured site and frozen effective identity;
    # check_target independently enforces the actual project's current policy
    # on dispatch, not when observing an already submitted producer.
    project_cap = effective if source == 'execution_limit' else None
    if project is not None and project.get('id') != target['project_id']:
        return False
    if source == 'execution_limit' and effective is None:
        return False
    try:
        expected, origin, site_limit = queue_walltime(project if project is not None else {'policy': {'max_seconds': project_cap}},
                                                      profile, requested, identifier)
    except (ValueError, PermissionError):
        return False
    return expected == effective and origin == source and type(site) is type(site_limit) and site == site_limit


def check_bound_run(state, node, active, run, *, project=None):
    from studio_worker.workspace.roadmap_execution import binding
    bound = run.get('bound_invocation') or {}
    target = node['target']
    inputs = {item['name']: item for item in active['inputs'].values()}
    expected_root = Path(state['directory']) / 'steps' / node['id']
    owner = binding(state, node)
    if (bound.get('owner') != owner or run.get('studio_workflow_binding') != owner or run.get('command') != node['argv']
            or bound.get('argv') != node['argv'] or bound.get('version') != node['version'] or bound.get('activation') != node.get('activation')
            or bound.get('inputs') != inputs or bound.get('root') != str(expected_root) or run.get('parameters') != node['parameters']
            or active.get('run_id') not in (None, run['id']) or run['engine'] != node['tool']
            or run['idempotency_key'] != 'roadmap:' + sha(encoded([state['id'], node['id']]))
            or any(run[key] != target[key] for key in ('project_id', 'cluster_id', 'resources'))
            or type(run['resources'].get('seconds')) is not type(target['resources'].get('seconds'))
            or not _bound_walltime_matches(target, run, project=project)
            or Path(run['remote_directory']) != expected_root / run['id']
            or run['cluster_snapshot']['version'] != target['profile_version']
            or sha(encoded(run['cluster_snapshot'].get('activation', ''))) != target['queue_activation_sha256']
            or {**run['cluster_snapshot']['environment'], 'id': node['environment']['id']} != node['environment']):
        raise ValueError('Scheduler run is not the invocation frozen for this step')
    snapshots = {item['name']: (item['source'], item['sha256'], item['size']) for item in run['snapshots']}
    if snapshots != {name: (item['path'], item['sha256'], item['size']) for name, item in inputs.items()}:
        raise ValueError('Scheduler input snapshot differs from its bound producer')


def assert_bound_submission(service, run, context):
    from studio_worker.workspace.roadmap_execution import records, check_dispatch_inputs
    state, snapshot, node, active = records(service, context)
    if active['status'] != 'submitting':
        raise PermissionError('Confirmed roadmap submission phase required')
    project = service.store.get('project', node['target']['project_id'])
    check_bound_run(state, node, active, run, project=project)
    check_target(service, snapshot, node, original_queue_policy=run.get('queue_policy_snapshot'))
    check_dispatch_inputs(service, state, snapshot, node, active)


def advance(controller, state, snapshot, node, active):
    from studio_worker.workspace.roadmap_execution import RoadmapContext, binding
    from studio_worker.workspace.roadmap_invocation import check_prepared_inputs
    service = controller.service
    clusters = service.clusters
    key = 'roadmap:' + sha(encoded([state['id'], node['id']]))
    owner = binding(state, node)
    if active.get('run_id'):
        run = clusters.raw(active['run_id'])
    else:
        run = next((r for r in service.store.list('cluster-run') if r['project_id'] == node['target']['project_id']
                    and r['idempotency_key'] == key), None)
    if run is None:
        if active['status'] not in ('pending', 'preparing'):
            active.update(status='unknown', reason='Reconcile the original scheduler submission')
            return
        check_target(service, snapshot, node)
        inputs = controller._build(state, snapshot, node)
        check_prepared_inputs(node, inputs)
        active.update(status='preparing', inputs=inputs)
        controller.store.put('roadmap-state', state)
        target = node['target']
        spec = {k:target[k] for k in ('project_id', 'cluster_id', 'max_seconds', 'resources')}
        spec.update(engine=node['tool'], name=node['label'], parameters=node['parameters'], idempotency_key=key,
                    studio_workflow_binding=owner)
        record = clusters.prepare_bound(spec, argv=node['argv'], version=node['version'],
            inputs={v['name']:v for v in inputs.values()}, output_root=directory(execution_root(service,state),'steps/'+node['id']),
            owner=owner, activation=node.get('activation'))
        run = clusters.raw(record['id'])
    check_bound_run(state, node, active, run)
    active.update(run_id=run['id'], run_status=run['status'], job_id=run.get('job_id'), directory=run['remote_directory'])
    exit_code = (run.get('exit') or {}).get('exit_code')
    if type(exit_code) is int:
        active['exit'] = {'exit_code': exit_code}
    if run['status'] in ('draft', 'ready'):
        if run.get('submit_attempted') or active['status'] == 'unknown':
            active.update(status='unknown', reason='Submission already attempted; reconcile its receipt')
            return
        # Clusters.submit durably reserves a unique attempt before contacting the scheduler.
        active.update(status='submitting')
        controller.store.put('roadmap-state', state)
        try:
            context = RoadmapContext(state['id'], node['id'], service._tool_workflow_token)
            result = clusters.submit(run['id'], _roadmap_context=context)
        except PermissionError as error:
            if str(error) != 'Project concurrency limit reached':
                raise
            active.update(status='prepared')
            controller.store.put('roadmap-state', state)
            return
        active.update(status='unknown' if result['status']=='unknown' else 'submitted', run_status=result['status'], job_id=result.get('job_id'))
    elif run['status'] == 'succeeded':
        collect(state, node, active, run)
    elif run['status'] in ('failed', 'cancelled'):
        active.update(status=run['status'], reason=run.get('error') or str(run.get('exit')))
    else:
        active.update(status='unknown' if run['status']=='unknown' else 'submitted')
