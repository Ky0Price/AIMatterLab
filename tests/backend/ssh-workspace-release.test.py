"""Real 0.3.4 desktop transport and worker across a single-source workspace migration."""
import importlib.util
import json
import os
from pathlib import Path
import pwd
import socket
import tempfile
import unittest


fixture_spec = importlib.util.spec_from_file_location('workspace_release_fixture',
                                                     Path(__file__).with_name('ssh-service-python.test.py'))
fixture = importlib.util.module_from_spec(fixture_spec)
fixture_spec.loader.exec_module(fixture)

from studio_worker.workspace.service_discovery import digest, discover
from studio_worker.workspace.service_migration import migration_plan, transfer_workspace_migration


@unittest.skipUnless(os.environ.get('STUDIO_TEST_RELEASED_034_WORKER'), 'Extracted, released 0.3.4 worker required')
class ReleasedWorkspaceTests(unittest.TestCase):
    def test_single_released_service_moves_to_physical_root(self):
        old_worker = Path(os.environ['STUDIO_TEST_RELEASED_034_WORKER'])
        old_transport = old_worker.parents[1] / 'terminal-service/python'
        with tempfile.TemporaryDirectory(prefix='aimlab-034-workspace-') as folder:
            home = Path(folder)
            workspace = home / 'original work'
            for leaf in ('workfile','software'):
                (workspace/leaf).mkdir(parents=True)
            with socket.socket() as free:
                free.bind(('127.0.0.1',0))
                port = free.getsockname()[1]
            namespace = 'released-034'
            legacy = home/'.local/state/gpu-sampling-studio/ssh-services'/namespace
            current = workspace/'.aimatterlab/job-service'
            self.addCleanup(fixture.TransportTests.stop_workers, legacy, port)
            old_hello, old_source, old_packed, _, _ = fixture.bundle(port, old_worker, profile_id=namespace, transport=old_transport)
            clients = []
            try:
                def client(hello, source, packed, transport):
                    instance = fixture.Client(home, hello, source, packed, transport=transport)
                    clients.append(instance)
                    return instance

                original = client(old_hello, old_source, old_packed, old_transport)
                ready = original.start()
                self.assertIsInstance(ready, dict, ready)
                self.assertEqual(ready['root'],str(legacy))
                host = {key:ready[key] for key in ('uid','hostname','machineId')}
                identity = {**host, 'account':pwd.getpwuid(host['uid']).pw_name}
                resource = digest(namespace, host['hostname'], host['uid'], host['machineId'], identity['account'])
                registration = {'root':str(workspace),'profile_id':namespace,'account':identity['account'],'host_identity':host,
                                'resource_id':resource,'workspace_id':digest(resource,str(workspace))}
                self.assertEqual(original.request('/api/resource-workspace/register', registration)['status'],200)
                project = original.request('/api/projects',{'name':'Retained project','policy':{'input_roots':[str(workspace/'workfile')]}})
                self.assertEqual(project['status'],200)
                project_id = project['data']['id']
                (workspace/'workfile'/'original.dat').write_bytes(b'original input')
                history = legacy / 'observed-result.txt'
                history.write_bytes(b'original result')

                def inspect(login=host['hostname']):
                    return discover(home, str(workspace), identity['account'], login, host['machineId'], 'new-desktop', True)

                observation = inspect()
                self.assertEqual((observation['reason'],observation['sourceCount']),('competing_service_bindings',1))
                plan = migration_plan(str(workspace),identity,observation)[1]
                self.assertEqual(plan['level'],'ready')
                self.assertEqual(original.request('/api/health')['data']['root'], str(legacy))
                new_hello, _, _, _, _ = fixture.bundle(port,profile_id=plan['targetNamespace'],workspace=workspace)
                record = transfer_workspace_migration(home, str(workspace), identity, 'new-desktop', plan['fingerprint'],
                                                      new_hello['expected_runtime_id'])
                self.assertIsNotNone(record)
                endpoint = record['target']
                self.addCleanup(fixture.TransportTests.stop_workers, current, endpoint['port'])
                transferred = inspect()
                self.assertEqual(transferred['retiredSourceRoots'], [str(legacy)])
                self.assertEqual(transferred['root'],str(current))
                old_retry = client(old_hello, old_source, old_packed, old_transport)
                rejected = old_retry.start()
                self.assertEqual(rejected[0],'ERROR', rejected)
                self.assertEqual(rejected[2]['code'],'namespace_unsafe')
                self.assertEqual(fixture.TransportTests.owned_workers(legacy,port),[])
                hello, source, packed, _, _ = fixture.bundle(endpoint['port'],profile_id=plan['targetNamespace'],workspace=workspace)
                modern = client(hello,source,packed,fixture.TRANSPORT)
                ready = modern.start()
                self.assertIsInstance(ready,dict,ready)
                self.assertEqual(ready['root'],str(current))
                self.assertEqual(modern.request('/api/health')['data']['root'],str(current))
                self.assertIn(project_id, {item['id'] for item in modern.request('/api/projects')['data']})
                self.assertTrue((current/'worker.sqlite').is_file())
                self.assertEqual((workspace/'workfile'/'original.dat').read_bytes(),b'original input')
                self.assertEqual(history.read_bytes(),b'original result')
                self.assertFalse((legacy/'connection.json').exists())
                self.assertEqual(json.loads((legacy/'ssh-service.json').read_bytes())['role'],'retired-workspace-service')
                remote = inspect('another-login-node')
                self.assertEqual((remote['reason'],remote['ownerHostname'],remote['ownerRoot']),
                                 ('owner_host_unavailable',host['hostname'],str(current)))
            finally:
                for instance in clients:
                    instance.dispose()
                for root in (legacy,current):
                    path = root / 'ssh-service.json'
                    if path.exists():
                        marker = json.loads(path.read_bytes())
                        if 'port' in marker:
                            fixture.TransportTests.stop_workers(root,marker['port'])


if __name__ == '__main__':
    unittest.main()
