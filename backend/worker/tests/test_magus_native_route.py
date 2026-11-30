"""Fast data-contract checks only: no MAGUS imports, model loads or external processes."""
import ast
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch,MagicMock

TOOLS=Path(__file__).resolve().parents[1]/'studio_worker/tools'
SPEC=importlib.util.spec_from_file_location('native_plan_contract',TOOLS/'magus_native_plan.py')
plan=importlib.util.module_from_spec(SPEC);SPEC.loader.exec_module(plan)
ROOT=TOOLS.parents[3]


class NativeRouteContract(unittest.TestCase):
    def test_registry_and_program_coverage(self):
        inventory=json.loads((ROOT/'contracts/tools/magus-native-inventory.json').read_bytes())
        self.assertEqual(set(plan.CALCULATORS),set(inventory['calculators']))
        self.assertEqual(set(plan.CONNECTORS),set(inventory['connectors']))
        programs=json.loads((ROOT/'contracts/tools/magus-external-programs.json').read_bytes())['programs']
        self.assertTrue(set(plan.PROGRAMS)<=set(programs))
        self.assertEqual(len(plan.RECIPES),4)
        self.assertTrue(all((TOOLS/n).is_file() for n in (plan.DRIVER,*plan.HELPERS)))

    def test_every_plugin_has_native_dispatch_plan(self):
        for plugin in plan.CALCULATORS:
            with self.subTest(plugin=plugin):
                active=plugin in ('dp-otf','mace','mattersim','nep','mtp','mtp2','mtp-lammps')
                op=plan.operation('search',{'native_plugin':plugin,'native_ml':active})
                cfg={'MainCalculator':{'calculator':plugin,'jobPrefix':'Main','mode':'serial'}}
                if active:cfg={'MainCalculator':{'calculator':'emt','jobPrefix':'Reference'},'MLCalculator':{'calculator':plugin,'jobPrefix':'ML'}}
                stages=plan.config(op,cfg,set())
                self.assertIn(plugin,[s['plugin'] for s in stages])

    def test_connector_keeps_stage_options(self):
        for connector in plan.CONNECTORS:
            op=plan.operation('calculate',{'native_plugin':connector,'native_ml':True})
            cfg={'MainCalculator':{'calculator':'emt','jobPrefix':'Ref'},'MLCalculator':{'connect':connector,'calculator':['mtp','mtp2'],'jobPrefix':['Robust','Accurate'],'mode':['serial','serial'],'maxStep':[2,3]}}
            stages=plan.config(op,cfg,set());self.assertEqual(stages[-1]['options']['maxStep'],3)

    def test_project_upload_cannot_replace_driver_or_models(self):
        base={'config.yaml','native-models.yaml','structures.traj'}
        self.assertEqual(plan.filenames('calculate',base|{'inputFold/M/mace_setting.yaml'}),base|{'inputFold/M/mace_setting.yaml'})
        for name in ('magus_native_driver.py','native-work/config.yaml','inputFold/M/a.pt','inputFold/M/a.pth.tar','inputFold/M/a.pkl','inputFold/M/POTCAR','inputFold/../config.yaml'):
            with self.subTest(name=name),self.assertRaises(ValueError):plan.filenames('calculate',base|{name})

    def test_nested_queue_and_project_commands_are_not_dispatched(self):
        op=plan.operation('calculate',{'native_plugin':'emt'})
        for change in ({'mode':'parallel'},{'exeCmd':'ssh host program'},{'jobPrefix':'..'}):
            with self.subTest(change=change),self.assertRaises(ValueError):plan.config(op,{'MainCalculator':{'calculator':'emt','jobPrefix':'Main',**change}},set())

    def test_inherited_launcher_settings_are_checked(self):
        op=plan.operation('calculate',{'native_plugin':'emt'})
        for settings in ({'mode':'parallel'},{'preProcessing':'python untrusted.txt'}):
            with self.subTest(settings=settings),self.assertRaises(ValueError):plan.config(op,{**settings,'MainCalculator':{'calculator':'emt','jobPrefix':'Main'}},set())

    def test_shell_checks_every_command_without_launching_processes(self):
        def module(name):
            spec=importlib.util.spec_from_file_location(name,TOOLS/(name+'.py'));value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value);return value
        with patch.dict(sys.modules,{'magus_native_plan':plan}):models=module('magus_native_models')
        process=module('magus_native_process');events=[];original=process.subprocess.Popen
        with tempfile.TemporaryDirectory() as directory,patch.dict(sys.modules,{'magus_native_models':models}),patch.object(process.subprocess,'Popen',MagicMock()) as launch:
            with process.binding(Path(directory).resolve(),{},events):
                process.subprocess.Popen('echo ok\nprintf done',shell=True,cwd=directory)
                self.assertEqual(launch.call_count,1)
                for text in ('echo ok\nunregistered-tool x','echo ok; python uploaded.txt','/project/cp source target','echo ok & echo detached'):
                    with self.subTest(text=text),self.assertRaises((ValueError,FileNotFoundError)):process.subprocess.Popen(text,shell=True,cwd=directory)
                self.assertEqual(launch.call_count,1)
            self.assertIs(process.subprocess.Popen,launch)
        self.assertIs(process.subprocess.Popen,original)

    def test_queue_collection_matches_exact_entrypoint(self):
        entry=str((TOOLS/plan.DRIVER).resolve());run={'command':['/env/python',entry,'queue','search','cuda','{}'],'bound_invocation':{'version':{'tool_executable':entry}}}
        self.assertIn('simulation/final-generation.traj',plan.collection(run))
        self.assertIn('simulation/native-artifacts.zip',plan.collection(run))
        run['command'][1]='/project/untrusted.py';self.assertEqual(plan.collection(run),())

    def test_native_collection_hides_raw_resource_copies(self):
        adapter=MagicMock();adapter.return_value.collect.return_value=[{'name':'native-artifacts.zip'},{'name':'native-work/calcFold/V/paw-library/Si/POTCAR'}]
        modules={'studio_worker.tools.adapters':SimpleNamespace(Adapter=adapter),'studio_worker.infrastructure.util':SimpleNamespace(contained=MagicMock(),stable_file_snapshot=MagicMock()),'studio_worker.tools.magus_native_plan':plan}
        path=TOOLS.parent/'workspace/run_artifacts.py';spec=importlib.util.spec_from_file_location('native_artifact_contract',path);module=importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules,modules):
            spec.loader.exec_module(module);service=module.RunArtifactsMixin();run={'id':'fixture','engine':'magus.calculate','directory':'/run','validation':{},'parameters':{'native_plugin':'vasp'}}
            self.assertEqual(service._collect_run_artifacts(run)['artifacts'],[{'name':'native-artifacts.zip'}])
            with self.assertRaises(ValueError):service._collect_run_artifacts(run,['native-work/calcFold/V/POTCAR'])
            service.store=SimpleNamespace(run=lambda identifier:run)
            with self.assertRaises(ValueError):service.file('fixture','native-work/calcFold/V/POTCAR')
            run['parameters']={};self.assertEqual(len(service._collect_run_artifacts(run)['artifacts']),2)

    def test_compatibility_modules_parse_without_optional_imports(self):
        # Parse adapters without importing optional scientific engines.
        for filename in ('magus_native_compat.py','magus_native_plugins.py','magus_native_training.py'):
            ast.parse((TOOLS/filename).read_text(encoding='utf-8'))


if __name__=='__main__':unittest.main()
