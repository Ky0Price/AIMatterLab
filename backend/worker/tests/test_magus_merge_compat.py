"""MAGUS integration regressions for upstream interface merges; no scientific execution."""
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from studio_worker.tools import magus_resource_jobs as jobs
from studio_worker.workspace import roadmap_execution, roadmap_invocation, roadmap_magus, roadmap_outputs


class MagusMergeCompatibility(unittest.TestCase):
    def test_roadmap_retains_magus_routes_and_parameter_identity(self):
        for engine in roadmap_magus.magus.ENGINES:
            self.assertIsNone(roadmap_invocation.unsupported_reason({'tool': engine}, False))
        parameters = {'train_nep': True, 'use_ml': True}
        version = {'version': 'reviewed'}
        definition = {'inputs': {}, 'outputs': {}, 'files': {}, 'executable': 'magus'}
        with patch.object(roadmap_magus, 'definition', return_value=definition), patch.object(roadmap_invocation, 'native_version', return_value=version) as identify:
            result = roadmap_invocation.resolve_tool(None, {'tool': 'magus.search'}, parameters, {}, {}, None, {'config': {}})
            self.assertEqual(result['version'], version)
            identify.assert_called_once_with('magus.search', {}, parameters)
        node = {'tool': 'magus.search', 'entry': {'kind': 'native_adapter'}, 'parameters': parameters, 'version': version}
        with patch.object(roadmap_invocation, 'native_version', return_value=version) as identify:
            roadmap_invocation.verify_native_invocation(node, {})
            identify.assert_called_once_with('magus.search', {}, parameters)

    def test_roadmap_keeps_native_magus_diagnostic_exit_contract(self):
        run = {'engine': 'magus.explain-error', 'status': 'succeeded', 'launch_claim': {'token': 'claim'},
               'exit': {'launch_claim': 'claim', 'exit_code': 1}}
        roadmap_execution.check_local_exit(run)
        run['engine'] = 'magus.doctor'
        with self.assertRaises(ValueError):
            roadmap_execution.check_local_exit(run)

    def test_magus_outputs_keep_native_hash_observation_and_consumption(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            (root / 'out.traj').write_bytes(b'not a scientific trajectory')
            node = {'id': 'calculate', 'tool': 'magus.calculate', 'outputs': {
                'calculated': {'name': 'out.traj', 'resource': 'result', 'format': 'ase-traj'}}}
            state, active = {'artifacts': {}}, {'inputs': {}}
            run = {'id': 'run', 'engine': 'magus.calculate', 'status': 'succeeded'}
            observed = {'size': 27, 'sha256': 'a' * 64, 'facts': {'frames': 2}}
            with patch.object(roadmap_magus, 'observation', return_value=observed) as observe, patch.object(roadmap_magus, 'consumption', return_value=[]) as consume:
                roadmap_outputs.collect_outputs(state, node, active, run, root)
                observe.assert_called_once_with(run, node['outputs']['calculated'], root / 'out.traj')
                consume.assert_called_once_with(run, {})
            self.assertEqual(active['status'], 'passed')
            self.assertEqual(active['outputs']['calculated']['status'], 'observed')
            self.assertEqual(state['artifacts']['result']['sha256'], observed['sha256'])

    def test_resource_recheck_supplies_project_and_queue_to_new_resolver(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            work = root / 'workfile'
            work.mkdir()
            (work / '.aimatterlab-jobs').mkdir()
            workspace = {'id': 'workspace', 'resource_id': 'ssh:fixture', 'root': str(root)}
            target = {'cluster_id':'cluster','project_id':'project','environment_id': 'queue-env', 'queue': 'short', 'queue_target_id': 'queue-1'}
            active = {'id': 'activation', 'engine':'private.magus-native-calculate-cpu','target': target, 'resource_id': 'ssh:fixture', 'workspace_id': 'workspace'}
            project = {'id': 'project', 'policy': {'engines': ['private.magus-native-calculate-cpu']}}
            run = {'engine': project['policy']['engines'][0], 'project_id': 'project', 'cluster_id': 'cluster', 'parameters': {},
                   'command': ['python', 'native-driver'], 'snapshots': []}
            run['bound_invocation'] = {'owner': {'kind': 'magus-job', 'activation_id': 'activation', 'resource_id': 'ssh:fixture', 'workspace_id': 'workspace'},
                                       'version': {'identity': 'reviewed'},
                                       'root': str(work / '.aimatterlab-jobs' / jobs.fingerprint(['project', 'workspace']))}
            Path(run['bound_invocation']['root']).mkdir()
            tool = {'argv': run['command'], 'version': run['bound_invocation']['version']}
            service = SimpleNamespace(store=SimpleNamespace(get=lambda kind, key: active if kind == jobs.ACTIVE else project))
            with patch.object(jobs, 'verified_workspace', return_value=workspace), patch.object(jobs, 'input_roots', return_value=[root]), patch.object(jobs, 'resolve_invocation', return_value=tool) as resolve:
                self.assertEqual(jobs.recheck(service, run), tool)
                resolve.assert_called_once_with(service, run['engine'], {}, project_id='project', environment_id='queue-env', cluster_id='cluster', queue='short', queue_target_id='queue-1', activation_id='activation')

    def test_frame_reader_uses_upstream_run_project_and_cluster_scope(self):
        from studio_worker.compute.cluster import Clusters
        run = {'id': 'run', 'project_id': 'project', 'cluster_id': 'cluster'}
        service = object.__new__(Clusters)
        service.raw = lambda identifier: run
        service.allowed = lambda project, cluster: None
        for project_id, cluster_id in [('foreign', 'cluster'), ('project', 'foreign')]:
            with self.subTest(project=project_id, cluster=cluster_id), self.assertRaises(PermissionError):
                Clusters._result_run(service, 'run', project_id, cluster_id)
        with patch.object(Clusters, '_result_run', side_effect=PermissionError('wrong result scope')) as scoped:
            with self.assertRaisesRegex(PermissionError, 'wrong result scope'):
                Clusters.result_frame(service, 'run', 'simulation/out.traj', 0, project_id='project', cluster_id='cluster')
            scoped.assert_called_once_with('run', 'project', 'cluster')

    def test_tracking_interrupted_magus_child_never_submits_or_observes_a_scheduler(self):
        from studio_worker.compute.cluster import Clusters
        import threading
        clusters = object.__new__(Clusters)
        run = {'id': 'run', 'project_id': 'project', 'cluster_id': 'cluster', 'status': 'tracking_interrupted',
               'bound_invocation': {'owner': {'kind': 'magus-generation-child'}}}
        clusters.service = SimpleNamespace()
        clusters.store = SimpleNamespace(lock=threading.RLock())
        clusters.raw = lambda identifier: run
        clusters.allowed = lambda *_: ({}, {})
        clusters.run = lambda identifier: run
        with patch.object(Clusters, 'validate', side_effect=AssertionError('No validation or dispatch')):
            self.assertIs(clusters.submit('run'), run)
            self.assertIs(clusters.poll('run'), run)
            self.assertIs(clusters.cancel('run'), run)

    def test_physical_service_rejects_a_magus_workspace_registered_for_another_root(self):
        from studio_worker.workspace import resource_workspace
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary).resolve()
            service = SimpleNamespace(root=root / 'A' / '.aimatterlab' / 'job-service')
            other = root / 'B'
            other.mkdir()
            for child in ('workfile', 'software'):
                (other / child).mkdir()
            with self.assertRaisesRegex(PermissionError, 'another physical workspace'):
                resource_workspace._layout(service, str(other))

    def test_setup_only_installation_supplies_identity_not_a_science_grant(self):
        workspace = {'id': 'workspace', 'resource_id': 'resource'}
        active = {'id': 'activation', 'engine': 'private.magus-demo', 'target': {'project_id': 'workflow-scope-setup',
                  'cluster_id': 'cluster', 'environment_id': 'env', 'queue': 'short'}}
        installation = {'conversation_scope': {'workflow': 'resource-tool', 'owner': 'chat', 'target': 'cluster',
                        'workspaceId': 'workspace', 'targetId': 'cluster'}, 'policy': {'engines': ['installation.check']}}
        service = SimpleNamespace(store=SimpleNamespace(get=lambda *args, **kwargs: installation))
        project = {'id': 'science', 'policy': {'engines': [active['engine']], 'clusters': ['cluster']}}
        self.assertTrue(jobs.permits_activation(service, workspace, active, project))
        self.assertFalse(jobs.permits_activation(service, {'id': 'elsewhere'}, active, project))
        self.assertFalse(jobs.permits_activation(service, workspace, active, {**project, 'conversation_scope': {'owner': 'other'}}))
        with patch.object(jobs, 'resolve_invocation', return_value={'argv': ['fixture']}) as resolve:
            self.assertEqual(jobs.resolve_scientific_activation(service, workspace, active, project, {}), {'argv': ['fixture']})
            self.assertEqual(resolve.call_args.kwargs['project_id'], 'workflow-scope-setup')
        installed = {**active, 'manifest': {'id': 'fixture'}, 'resource_id': 'resource', 'workspace_id': 'workspace'}
        service.store.list = lambda *args: [installed]
        with patch.object(jobs, 'target_for') as target:
            self.assertEqual(jobs.choices(service, workspace, [installed['manifest']], [{**project, 'policy': {'engines': [], 'clusters': ['cluster']}}]), [])
            target.assert_not_called()

    def test_resource_choices_do_not_offer_another_projects_activation(self):
        definition = {'id': 'fixture'}
        active = {'id': 'activation', 'resource_id': 'resource', 'workspace_id': 'workspace', 'manifest': definition,
                  'engine': 'private.magus-native-calculate-cpu', 'target': {'project_id': 'original', 'cluster_id': 'cluster'}}
        project = {'id': 'other', 'policy': {'engines': [active['engine']], 'clusters': ['cluster']}}
        service = SimpleNamespace(store=SimpleNamespace(list=lambda kind: [active]))
        with patch.object(jobs, 'target_for') as target:
            self.assertEqual(jobs.choices(service, {'id': 'workspace', 'resource_id': 'resource'}, [definition], [project]), [])
            target.assert_not_called()


if __name__ == '__main__':
    unittest.main()
