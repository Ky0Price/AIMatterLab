"""Compare a bound run with the graph's distinct request and allocation fields."""
import copy
from pathlib import Path
import unittest

from studio_worker.compute.cluster import queue_walltime, scheduler_headers
from studio_worker.tools.package_contract import encoded, sha
from studio_worker.workspace.roadmap_cluster import check_bound_run
from studio_worker.workspace.roadmap_execution import binding


def fixture(requested=None, *, site=30, project_limit=60, required=None, scheduler='slurm'):
    queue = {'id': 'owned', 'limits': {'cpus': 1, 'gpus': 0, 'memory_mb': 32, 'max_seconds': site}}
    if required is not None:
        queue.update(requires_walltime=True, default_seconds=required)
    project = {'id': 'original', 'policy': {'max_seconds': project_limit}}
    profile = {'version': 4, 'queue_targets': [queue], 'limits': dict(queue['limits']), 'scheduler': scheduler,
               'environment': {'executables': {'python': '/usr/bin/python3'}}}
    effective, origin, site_limit = queue_walltime(project, profile, requested, 'owned')
    target = {'project_id': project['id'], 'cluster_id': 'site', 'profile_version': 4, 'max_seconds': requested,
              'queue_activation_sha256': sha(encoded('')),
              'resources': {'queue_target_id': 'owned', 'queue': 'owned', 'cpus': 1, 'gpus': 0, 'memory_mb': 32, 'seconds': effective}}
    state = {'id': 'a' * 64, 'task_id': 'task', 'directory': '/original/task/graph', 'snapshot_sha256': 'b' * 64}
    node = {'id': 'producer', 'tool': 'trajectory.density', 'argv': ['python', 'density.py'], 'version': {'version': 'v1'},
            'parameters': {'stride': 3}, 'environment': {**profile['environment'], 'id': 'owned'}, 'target': target}
    asset = {'name': 'trajectory.xyz', 'path': '/original/input', 'sha256': 'c' * 64, 'size': 32}
    active = {'inputs': {'trajectory': asset}, 'run_id': 'original-run'}
    owner = binding(state, node)
    run = {**copy.deepcopy(target), 'max_seconds': effective, 'user_max_seconds': requested, 'walltime_source': origin, 'site_max_seconds': site_limit,
           'id': 'original-run', 'remote_directory': '/original/task/graph/steps/producer/original-run', 'cluster_snapshot': profile,
           'queue_target_snapshot': copy.deepcopy(queue), 'studio_workflow_binding': owner, 'command': node['argv'],
           'engine': node['tool'], 'parameters': copy.deepcopy(node['parameters']), 'job_name': 'gss-original-run', 'idempotency_key': 'roadmap:' + sha(encoded([state['id'], node['id']])),
           'snapshots': [{'name': asset['name'], 'source': asset['path'], 'sha256': asset['sha256'], 'size': asset['size']}],
           'bound_invocation': {'owner': owner, 'argv': node['argv'], 'version': node['version'], 'inputs': {asset['name']: asset},
                                'root': str(Path(state['directory']) / 'steps' / node['id'])}}
    return state, node, active, run, project


class BoundRoadmapWalltimeTest(unittest.TestCase):
    def test_freeze_dispatch_and_historical_producer_keep_distinct_fields(self):
        for scheduler in ('slurm', 'lsf'):
            for user, options, origin, effective in (
                    (None, {}, 'site_default', 30), (None, {'required': 20}, 'site_requirement', 20),
                    (None, {'project_limit': 25}, 'execution_limit', 25), (18, {}, 'user', 18),
                    (None, {'site': None, 'project_limit': None}, 'site_default', None)):
                with self.subTest(scheduler=scheduler, source=origin):
                    state, node, active, run, project = fixture(user, scheduler=scheduler, **options)
                    self.assertEqual((run['walltime_source'], run['max_seconds']), (origin, effective))
                    check_bound_run(state, node, active, run, project=project)
                    check_bound_run(state, node, active, run)
                    headers = scheduler_headers(run)
                    self.assertEqual(any('--time=' in line or line.startswith('#BSUB -W ') for line in headers), origin != 'site_default')

    def test_original_declaration_effective_cap_and_provenance_cannot_be_substituted(self):
        for changes in ({'max_seconds': 31}, {'max_seconds': 30.0}, {'resources': {'seconds': 29}}, {'user_max_seconds': 30},
                        {'walltime_source': 'user'}, {'walltime_source': 'execution_limit'}, {'site_max_seconds': 31},
                        {'queue_target_snapshot': {'id': 'another'}}, {'site_max_seconds': 30.0}, {'parameters': {'stride': 4}}):
            state, node, active, run, project = fixture()
            with self.subTest(changes=changes), self.assertRaisesRegex(ValueError, 'invocation frozen'):
                check_bound_run(state, node, active, {**run, **changes}, project=project)
        state, node, active, run, project = fixture(project_limit=25)
        with self.assertRaisesRegex(ValueError, 'invocation frozen'):
            check_bound_run(state, node, active, run, project={**project, 'policy': {'max_seconds': 24}})

    def test_user_walltime_provenance_is_verified_before_and_after_dispatch(self):
        for scheduler in ('slurm', 'lsf'):
            state, node, active, run, project = fixture(11, scheduler=scheduler)
            check_bound_run(state, node, active, run, project=project)
            check_bound_run(state, node, active, run)
            for field, value in (('user_max_seconds', None), ('walltime_source', 'site_default'), ('site_max_seconds', 31)):
                candidate = copy.deepcopy(run)
                candidate[field] = value
                for kwargs in ({'project':project}, {}):
                    with self.subTest(scheduler=scheduler, field=field, dispatch=bool(kwargs)), self.assertRaisesRegex(ValueError, 'invocation frozen'):
                        check_bound_run(state, node, active, candidate, **kwargs)

    def test_historical_receipts_without_provenance_keep_the_exact_frozen_cap(self):
        state, node, active, run, _ = fixture(18)
        del run['user_max_seconds'], run['site_max_seconds'], run['walltime_source']
        check_bound_run(state, node, active, run)
        old_node, old_run = copy.deepcopy(node), copy.deepcopy(run)
        del old_node['target']['resources']['seconds'], old_run['resources']['seconds']
        check_bound_run(state, old_node, active, old_run)
        default_state, default_node, default_active, default_run, _ = fixture()
        del default_run['user_max_seconds'], default_run['site_max_seconds'], default_run['walltime_source']
        with self.assertRaisesRegex(ValueError, 'invocation frozen'):
            check_bound_run(default_state, default_node, default_active, default_run)
        for changes in ({'max_seconds': 30}, {'user_max_seconds': 18}):
            with self.subTest(changes=changes), self.assertRaisesRegex(ValueError, 'invocation frozen'):
                check_bound_run(state, node, active, {**run, **changes})


if __name__ == '__main__':
    unittest.main()
