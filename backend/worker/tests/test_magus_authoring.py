"""Authored MAGUS files and preflight do not run a scientific engine."""
import hashlib
from pathlib import Path
import tempfile
import os
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from studio_worker.tools import magus_resource_jobs as jobs


class MagusAuthoring(unittest.TestCase):
    def test_preserve_exact_content_and_do_not_overwrite_other_inputs(self):
        for operation in ('generate', 'calculate', 'search'):
            with self.subTest(operation=operation), tempfile.TemporaryDirectory() as root:
                project = {'id': 'project'}
                lock = __import__('threading').RLock()
                service = SimpleNamespace(root=Path(root).resolve(), store=SimpleNamespace(get=lambda k, i: project, lock=lock), input_name=lambda n: n)
                original = service.root/'projects/project/inputs/config.yaml'
                original.parent.mkdir(parents=True)
                original.write_bytes(b'original: true\n')
                text = '# user whitespace stays\r\nformula: [Al]\r\n'
                ports = {'config': ('config.yaml', 'yaml'), 'template':('inputFold/EMT/emt.yaml','yaml')}
                result = jobs.authored_files(service, project, {'authored_files':{'config.yaml':text}}, ports)
                staged = Path(result['config.yaml'])
                self.assertEqual(staged.read_bytes(), text.encode())
                self.assertEqual(staged.parent.name, hashlib.sha256(text.encode()).hexdigest())
                self.assertEqual(original.read_bytes(), b'original: true\n')
                self.assertEqual(jobs.authored_files(service, project, {'authored_files':{'config.yaml':text}}, ports), result)
                with self.assertRaises(ValueError):
                    jobs.authored_files(service, project, {'authored_files':{'config.yaml':text,'other.yaml':'bad'}}, ports)
                with self.assertRaises(ValueError):
                    jobs.authored_files(service, project, {'authored_files':{'config.yaml':'x'*(jobs.AUTHOR_LIMIT+1)}}, ports)
                with self.assertRaises(ValueError):
                    jobs.authored_files(service, project, {'authored_files':{'config.yaml':text,'inputFold/EMT/emt.yaml':'unexpected'}}, ports)

    def test_native_inline_can_bind_project_data_but_not_models_or_executables(self):
        from studio_worker.tools import magus_native_plan as native
        ports=native.ports('search')
        for filename in ('inputFold/MACE/mace_setting.yaml','formula-pool.txt','Seeds/gen1.traj'):
            result=jobs.native_inline_ports('search',ports,{filename:'/project/file'})
            self.assertEqual(result[filename],(filename,'data'))
            self.assertEqual(result['models'],ports['models'])
        for filename in ('inputFold/MACE/model.pt','data/POTCAR','inputFold/../file.yaml','native-models.yaml','inputFold/MACE/train.py'):
            with self.assertRaises(ValueError):
                jobs.native_inline_ports('search',ports,{filename:'/project/file'})

    def test_empty_native_catalog_can_be_frozen_without_overwriting_project_model_card(self):
        from studio_worker.tools import magus_native_plan as native
        with tempfile.TemporaryDirectory() as raw:
            project={'id':'project'}
            service=SimpleNamespace(root=Path(raw).resolve(),store=SimpleNamespace(get=lambda *_:project,lock=__import__('threading').RLock()),input_name=lambda n:n)
            contents={'config.yaml':'MainCalculator: {calculator: emt, jobPrefix: EMT}\n','native-models.yaml':'{}\n'}
            ports=native.ports('search')
            result=jobs.authored_files(service,project,{'authored_files':contents},ports)
            self.assertEqual(Path(result['native-models.yaml']).read_bytes(),b'{}\n')
            for change in ({'native-models.yaml':'unreviewed: 1\n'}, {'inputFold/MACE/mace_setting.yaml':'{}\n'}):
                with self.assertRaises(ValueError):
                    jobs.authored_files(service,project,{'authored_files':{**contents,**change}},ports)

    @unittest.skipIf(os.name=='nt', 'Worker SSH paths are POSIX paths')
    def test_project_yaml_read_keeps_scope_and_bytes_and_rejects_outside_root(self):
        with tempfile.TemporaryDirectory() as raw:
            root=Path(raw).resolve()
            scope={'owner':'a'*64,'workspaceId':'b'*64}
            project={'id':'science','conversation_scope':scope,'policy':{'input_roots':[root/'allowed']}}
            (root/'allowed').mkdir()
            path=root/'allowed/example.yaml'; path.write_bytes(b'# existing\r\na: true\r\n')
            outside=root/'outside.yaml'; outside.write_text('b: true')
            service=SimpleNamespace(root=root,store=SimpleNamespace(get=lambda *_: project))
            req={'resource_id':'resource','workspace_id':scope['workspaceId'],'project_id':'science','conversation_owner':scope['owner'],'path':str(path)}
            with patch.object(jobs,'verified_workspace',return_value={'id':scope['workspaceId'],'root':str(root)}), patch.object(jobs,'check_project_input') as inspect, patch('studio_worker.tools.archive_guard.guard_path_before_resolve'), patch('studio_worker.tools.archive_guard.assert_guidance_read'):
                self.assertEqual(jobs.read_yaml(service,req),{'text':'# existing\r\na: true\r\n'})
                self.assertEqual(inspect.call_count,1)
                with self.assertRaises(PermissionError): jobs.read_yaml(service,{**req,'conversation_owner':'c'*64})
                with self.assertRaises(ValueError): jobs.read_yaml(service,{**req,'path':str(outside)})
                self.assertEqual(inspect.call_count,1)

    @unittest.skipIf(os.name=='nt', 'Worker SSH paths are POSIX paths')
    def test_stage_template_read_uses_project_scope_and_rejects_models(self):
        with tempfile.TemporaryDirectory() as raw:
            root=Path(raw).resolve();allowed=root/'allowed';allowed.mkdir()
            owner='a'*64;workspace='b'*64
            project={'id':'science','conversation_scope':{'owner':owner,'workspaceId':workspace},'policy':{'input_roots':[allowed]}}
            service=SimpleNamespace(root=root,store=SimpleNamespace(get=lambda *_:project))
            template=allowed/'INCAR';template.write_bytes(b'ENCUT = 520\r\n')
            model=allowed/'model.pt';model.write_bytes(b'fake model');
            outside=root/'INCAR';outside.write_bytes(b'outside');(allowed/'KPOINTS').symlink_to(outside)
            req={'resource_id':'resource','workspace_id':workspace,'project_id':'science','conversation_owner':owner,'path':str(template)}
            with patch.object(jobs,'verified_workspace',return_value={'id':workspace,'root':str(root)}), patch.object(jobs,'check_project_input') as inspect, patch('studio_worker.tools.archive_guard.guard_path_before_resolve'), patch('studio_worker.tools.archive_guard.assert_guidance_read'):
                self.assertEqual(jobs.read_template(service,req),{'text':'ENCUT = 520\r\n'})
                with self.assertRaises(PermissionError): jobs.read_template(service,{**req,'conversation_owner':'c'*64})
                for blocked in (model,outside,allowed/'KPOINTS'):
                    with self.assertRaises(ValueError): jobs.read_template(service,{**req,'path':str(blocked)})
                self.assertEqual(inspect.call_count,1)
                self.assertEqual(template.read_bytes(),b'ENCUT = 520\r\n')

    def test_preflight_only_validates_original_owned_draft(self):
        workspace={'resource_id':'resource','id':'workspace'}
        owner={'kind':'magus-job','resource_id':'resource','workspace_id':'workspace','conversation_owner':'a'*64}
        run={'id':'b'*24,'bound_invocation':{'owner':owner},'project_id':'science','cluster_id':'cluster','engine':'private.magus-generate'}
        clusters=SimpleNamespace(raw=Mock(return_value=run),allowed=Mock(),validate=Mock(return_value={'status':'ready'}),submit=Mock(side_effect=AssertionError('Do not submit')))
        with patch.object(jobs,'verified_workspace',return_value=workspace):
            request={'resource_id':'resource','workspace_id':'workspace','run_id':run['id'],'project_id':'science','conversation_owner':'a'*64,'action':'validate'}
            self.assertEqual(jobs.access(SimpleNamespace(clusters=clusters),request),{'status':'ready'})
            with self.assertRaises(PermissionError): jobs.access(SimpleNamespace(clusters=clusters),{**request,'conversation_owner':'c'*64})
        clusters.validate.assert_called_once_with(run['id']); clusters.submit.assert_not_called()
