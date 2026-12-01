import copy
import json
from pathlib import Path
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

from studio_worker.compute.service import Service
from studio_worker.tools.package_contract import encoded, sha
from studio_worker.tools import trajectory_density
from studio_worker.transport.routes import dispatch
from studio_worker.workspace.group_contract import group_version
from studio_worker.workspace.roadmap_execution import RoadmapExecutions
from studio_worker.workspace.roadmap_tools import file_identity, check_md_parameters, md_velocity_source, tool_identity
from roadmap_dispatch_fixture import partial_md


class RoadmapExecutionTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.source = self.root/"input.xyz"
        self.source.write_text('1\nTime=1 Lattice="2 0 0 0 2 0 0 0 2" pbc="T T T" Properties=species:S:1:pos:R:3\nSi 1 0 0\n'
                               '1\nTime=2 Lattice="2 0 0 0 2 0 0 0 2" pbc="T T T" Properties=species:S:1:pos:R:3\nSi 0 1 0\n')
        self.service = Service(self.root/"worker",schedule=False)
        self.api = RoadmapExecutions(self.service)
        self.service.register_environment({"id":"cpu","name":"CPU","executables":{"python":sys.executable}})
        self.service.register_project({"id":"project","name":"Project","policy":{"input_roots":[str(self.root)],"environments":["cpu"],
                                      "engines":["trajectory.density"],"gpus":[0],"max_seconds":30,"max_concurrent":2}})
        self.graph={"schema_version":1,"inputs":["trajectory"],"outputs":["profile"],"resources":[
            {"id":"trajectory","label":"Trajectory","field":"file","basis":"user"},
            {"id":"profile","label":"Density","basis":"user","requirements":["two frames"],
             "checks":[{"requirement":"two frames","fact":"samples","op":"eq","value":2}]}],
            "steps":[{"id":"first","label":"Density","tool":"trajectory.density","inputs":[{"resource":"trajectory","port":"trajectory"}],
                      "outputs":[{"port":"density","resource":"profile"}]}]}
        self.body={"task_id":"task","name":"Test","original_request":"Analyze two frames","roadmap":self.graph,"parameters":{"file":str(self.source)},
                   "revision":1,"target":{"project_id":"project","environment_id":"cpu","gpu":0,"max_seconds":30}}

    def tearDown(self):
        self.service.close()
        self.service.store.db.close()
        self.temp.cleanup()

    def approve(self):
        digest=self.api.preview(self.body)["snapshot_sha256"]
        return self.api.confirm({"plan":self.body,"snapshot_sha256":digest})

    def test_mixed_tool_evidence_includes_only_frozen_independent_steps(self):
        for step_id, tool, dependencies in [('unavailable', 'analysis.example', []),
                                               ('dependent', 'trajectory.density', ['unavailable'])]:
            node = copy.deepcopy(self.graph['steps'][0])
            node.update(id=step_id, tool=tool, depends_on=dependencies)
            node['outputs'][0]['resource'] = step_id + '-out'
            self.graph['resources'].append({'id':step_id+'-out', 'label':step_id, 'basis':'user'})
            self.graph['outputs'].append(step_id+'-out')
            self.graph['steps'].append(node)
        preview = self.api.preview(self.body)
        self.assertEqual(preview['missing_tools'], [{'step_id':'unavailable','tool':'analysis.example','reason':'unsupported_graph_tool'}])
        self.assertEqual([item['step_id'] for item in preview['verified_steps']], ['first'])
        self.assertRegex(preview['verified_steps'][0]['verification_sha256'], '^[0-9a-f]{64}$')
        self.assertNotIn('snapshot_sha256', preview)
        with self.assertRaises(ValueError):
            self.api.confirm({'plan':self.body, 'snapshot_sha256':'a'*64})
        self.assertEqual(self.service.store.runs(), [])
        self.graph['steps'][1]['tool'] = 'trajectory.density'
        self.assertEqual(len(self.api.preview(self.body)['snapshot']['steps']), 3)

    def test_preview_distinguishes_an_unsupported_online_bias_and_missing_executable(self):
        node = self.graph['steps'][0]
        node.update(tool='gpumd.md', components=[{'id':'bias','role':'bias'}])
        self.assertEqual(self.api.preview(self.body)['missing_tools'][0]['reason'], 'unsupported_in_process_components')
        node.update(tool='trajectory.density')
        del node['components']
        with patch('studio_worker.workspace.roadmap_invocation.native_version',side_effect=FileNotFoundError('Missing executable')):
            preview = self.api.preview(self.body)
            self.assertEqual(preview['missing_tools'], [{'step_id':'first','tool':'trajectory.density','reason':'Missing executable'}])
            self.assertNotIn('snapshot', preview)

    def finish(self,key):
        for _ in range(200):
            self.api.advance(key)
            self.service.tick()
            state=self.api.status({"task_id":"task","execution_id":key})
            if state["status"] not in ("running","unknown"):
                return state
            time.sleep(.03)
        self.fail("Workflow did not finish")

    def group(self):
        second=copy.deepcopy(self.graph["steps"][0])
        second.update(id="second",outputs=[{"port":"density","resource":"repeat"}])
        self.graph["steps"].insert(0,second)
        self.graph["resources"].append({"id":"repeat","label":"Repeat","basis":"user","requirements":["three frames"],
                                       "checks":[{"requirement":"three frames","fact":"samples","op":"ge","value":3}]})
        self.graph["outputs"].reverse()
        self.graph["outputs"].insert(0,"repeat")
        steps=[{"id":n["id"],"tool_id":"density","function_id":"profile","package_version":"a"*64,
                "inputs":{"trajectory":{"input_id":"trajectory"}}} for n in self.graph["steps"]]
        steps[0]["depends_on"]=["first"]
        definition={"schema_version":1,"id":"two-profiles","name":"Two profiles","inputs":[{"id":"trajectory"}],"steps":steps,
                    "outputs":[{"id":n["outputs"][0]["resource"],"step_id":n["id"],"port_id":"density"} for n in self.graph["steps"]]}
        text=json.dumps(definition)
        self.graph["tool_group"]={"id":definition["id"],"version":group_version(text)}
        feature={"engine":"trajectory.density","package_version":"a"*64,"source_commit":"b"*40,"manifest_sha256":"c"*64,
                 "command":["{python}","-I","{entrypoint}"],"entrypoint_sha256":file_identity(trajectory_density.__file__)["sha256"],"parameters":{}}
        self.body["tool_group"]={"definition_text":text,"features":{n["id"]:copy.deepcopy(feature) for n in steps}}

    def test_repeat_group_freezes_inputs_and_reports_each_requirement(self):
        self.group()
        self.graph["resources"][1]["requirements"].append("human interpretation")
        approval=self.api.preview(self.body)
        self.assertEqual([n["id"] for n in approval["snapshot"]["steps"]],["first","second"])
        state=self.approve()
        self.source.write_text("edited original")
        self.assertEqual(self.api.snapshot({"task_id":"task","execution_id":state["id"]}),approval)
        state=self.finish(state["id"])
        self.assertEqual(state["status"],"failed")
        self.assertEqual([g["status"] for g in state["goals"]],["failed","needs_review"])
        self.assertEqual([c["status"] for c in state["goals"][1]["checks"]],["needs_review","passed"])
        self.assertEqual({n["status"] for n in state["nodes"].values()},{"passed"})
        self.assertEqual(len(self.service.store.runs()),2)
        for n in state["nodes"].values():
            self.assertEqual(n["consumed"][0]["sha256"],approval["snapshot"]["initial"]["trajectory"]["sha256"])
        replay=self.api.confirm({"plan":self.body,"snapshot_sha256":approval["snapshot_sha256"]})
        self.assertEqual(replay["id"],state["id"])
        with self.assertRaises(PermissionError):self.api.status({"task_id":"another","execution_id":state["id"]})

    def test_changed_review_or_unregistered_group_never_starts(self):
        review=self.api.preview(self.body)
        self.source.write_text("changed")
        with self.assertRaisesRegex(ValueError,"changed"):
            self.api.confirm({"plan":self.body,"snapshot_sha256":review["snapshot_sha256"]})
        self.group()
        self.body["tool_group"]["features"]["first"]["command"]=["other"]
        with self.assertRaisesRegex(ValueError,"equivalent"):self.api.preview(self.body)
        self.assertEqual(self.service.store.runs(),[])
        self.assertEqual(self.service.store.list("roadmap-state"),[])

    def test_tampered_frozen_file_and_changed_environment_block(self):
        state=self.approve()
        path=self.service.root/"roadmap-executions"/state["id"]/"inputs"/"trajectory"
        path.chmod(0o600);path.write_text("swapped")
        self.api.advance(state["id"])
        self.assertEqual(self.service.store.get("roadmap-state",state["id"])["status"],"failed")
        self.body["revision"]=2
        state=self.approve()
        self.service.register_environment({"id":"cpu","name":"Changed","executables":{"python":sys.executable}})
        self.api.advance(state["id"])
        self.assertEqual(self.service.store.get("roadmap-state",state["id"])["status"],"failed")
        self.assertEqual(self.service.store.runs(),[])

    def test_wrong_consumer_hash_cannot_accept_successful_process(self):
        state=self.approve()
        self.api.advance(state["id"])
        run=self.service.store.runs()[0]
        for _ in range(160):
            self.service.tick()
            if self.service.store.run(run["id"])["status"]=="succeeded":break
            time.sleep(.03)
        self.assertEqual(self.service.store.run(run["id"])["status"],"succeeded")
        receipt=Path(run["directory"])/"results"/"consumption.json"
        item=json.loads(receipt.read_text());item["sha256"]="0"*64;receipt.write_text(json.dumps(item))
        state=self.finish(state["id"])
        self.assertEqual(state["goals"][0]["status"],"unavailable")
        self.assertIn("Consumer read receipt",state["nodes"]["first"]["reason"])
        node = state['nodes']['first']
        self.assertEqual((node['run_status'], node['exit']['exit_code']), ('succeeded', 0))
        self.assertEqual(node['outputs']['density']['status'], 'observed')
        self.assertEqual(node['consumption']['status'], 'failed')
        self.assertNotIn('consumed', node)

    def test_unknown_submission_and_public_calls_cannot_relaunch(self):
        with self.assertRaises(PermissionError):dispatch(self.service,"POST","/api/workflow/roadmap/confirm",{},False)
        state=self.approve()
        with patch.object(self.service,"submit",side_effect=OSError("reply lost")):
            self.api.advance(state["id"])
        with patch.object(self.service,"submit",side_effect=AssertionError("unknown resubmit")):
            for _ in range(3):self.api.advance(state["id"])
        saved=self.api.status({"task_id":"task","execution_id":state["id"]})
        self.assertEqual(saved["status"],"unknown")
        self.assertEqual(len(self.service.store.runs()),1)
        original=saved["nodes"]["first"]["run_id"]
        with self.assertRaises(PermissionError):self.service.submit(original)
        with self.assertRaises(PermissionError):self.service.revise(original,{}, {})

    def test_formal_graph_freezes_cpu_memory_and_rejects_a_test_project_or_excess_request(self):
        self.body['target']['local_resources'] = {'cpus':2,'memory_mb':512}
        with self.assertRaisesRegex(PermissionError, 'formal local'):
            self.api.preview(self.body)
        project = self.service.store.get('project','project')
        project['policy']['local_compute'] = {'purpose':'compute','cpus':2,'memory_mb':256}
        self.service.register_project(project)
        with self.assertRaisesRegex(PermissionError,'exceeds'):
            self.api.preview(self.body)
        self.body['target']['local_resources']['memory_mb'] = 128
        approved = self.approve()
        snapshot = self.api.snapshot({'task_id':'task','execution_id':approved['id']})['snapshot']
        self.assertEqual(snapshot['steps'][0]['target']['local_resources'],{'cpus':2,'memory_mb':128})

    def test_per_step_target_keeps_project_authorization(self):
        self.body["node_environments"]={"first":"unapproved"}
        with self.assertRaises(PermissionError):self.api.preview(self.body)
        self.body["node_environments"]={"other":"cpu"}
        with self.assertRaisesRegex(ValueError,"Unknown per-node"):self.api.preview(self.body)

    def test_review_checks_native_controls_and_explicit_initial_velocities(self):
        controls=["time_step 0.5","ensemble nve","velocity 300 seed 42","run 2"]
        check_md_parameters({"time_step_fs":.5,"md":{"duration_ps":.001,"ensemble":"NVE"}},controls)
        with self.assertRaisesRegex(ValueError,"differs"):check_md_parameters({"steps":3},controls)
        self.assertEqual(md_velocity_source(self.source,controls),{"source":"control","seeds":[42]})
        with self.assertRaisesRegex(ValueError,"explicit velocity seed"):md_velocity_source(self.source,["velocity 300","run 2"])
        self.source.write_text('1\nProperties=species:S:1:pos:R:3:vel:R:3\nSi 1 0 0 0 1 0\n')
        self.assertEqual(md_velocity_source(self.source,["run 2"])["source"],"structure")

    def test_roadmap_contract_checks_combined_cycles_without_rewriting_legacy_components(self):
        from studio_worker.transport.roadmap import validate_roadmap
        from studio_worker.transport.task_schema import field_key
        first = self.graph['steps'][0]
        next_step = {'id':'next','tool':'analyzer','label':'Next step','inputs':[{'port':'source','resource':'profile'}],'outputs':[]}
        first['runtime'] = {'top':'potential'}
        self.graph['steps'].append(next_step)
        original = copy.deepcopy(self.graph)
        validate_roadmap(self.graph,field_key)
        self.assertEqual(self.graph,original)
        first['depends_on'] = ['next']
        with self.assertRaisesRegex(ValueError,'Cyclic roadmap'):
            validate_roadmap(self.graph,field_key)
        first['depends_on'] = ['missing']
        with self.assertRaisesRegex(ValueError,'Unknown roadmap prerequisite'):
            validate_roadmap(self.graph,field_key)
        del first['depends_on']
        first['components'] = [{'id':'nep','role':'potential'}]
        with self.assertRaisesRegex(ValueError,'one roadmap component representation'):
            validate_roadmap(self.graph,field_key)
        del first['runtime']
        validate_roadmap(self.graph,field_key)

    def test_advisory_finding_still_requires_execution_and_fresh_goal_evidence(self):
        from studio_worker.tools.adapters import Adapter
        original = Adapter.validate
        def advisory(adapter, *args, **options):
            if options.get('execution_only'):
                return original(adapter, *args, **options)
            raise ValueError('optional analysis finding')
        state = self.approve()
        with patch.object(Adapter, 'validate', advisory):
            self.api.advance(state["id"])
        queued = self.api.status({"task_id":"task","execution_id":state["id"]})
        self.assertEqual(queued["nodes"]["first"]["validation"]["message"], "optional analysis finding")
        self.assertEqual(self.service.store.runs()[0]["status"], "queued")
        self.assertEqual(self.finish(state["id"])["status"], "passed")
        self.body["revision"]=2
        new=self.approve()
        self.api.advance(new["id"])
        current=self.api.status({"task_id":"task","execution_id":new["id"]})
        run=self.service.store.run(current["nodes"]["first"]["run_id"])
        (Path(run["directory"])/"results"/"density.csv").write_text("old output")
        failed=self.finish(new["id"])
        self.assertEqual(failed["status"],"failed")
        self.assertIn("already exists",failed["nodes"]["first"]["reason"])

    def test_hard_target_failure_is_located_and_corrected_graph_can_retry(self):
        from studio_worker.tools.adapters import Adapter
        state = self.approve()
        with patch.object(Adapter, "runtime_check", side_effect=ValueError("registered target loader unavailable")):
            self.api.advance(state["id"])
        failed = self.api.status({"task_id":"task","execution_id":state["id"]})
        self.assertEqual(failed["nodes"]["first"]["reason"], "registered target loader unavailable")
        original = self.service.store.run(failed["nodes"]["first"]["run_id"])
        self.assertEqual((original["status"], original["execution_check"]["status"]), ("draft","failed"))
        ordinary = {"plan":self.body, "snapshot_sha256":state["snapshot_sha256"]}
        self.assertEqual(self.api.confirm(ordinary)["status"], "failed")
        receipt = self.api.preview(self.body)["retry_receipt"]
        with self.assertRaisesRegex(ValueError, "receipt changed"):
            self.api.confirm({**ordinary, "retry_receipt":"0"*64})
        retry = {**ordinary, "retry_receipt":receipt}
        self.assertEqual(self.api.confirm(retry)["status"], "running")
        completed = self.finish(state["id"])
        self.assertEqual(completed["status"], "passed")
        self.assertEqual(completed["nodes"]["first"]["run_id"], original["id"])
        self.assertEqual(completed["nodes"]["first"]["previous_preflight_failures"][0],original["execution_check"])
        self.assertEqual(self.api.confirm(retry)["status"], "passed")
        self.assertEqual(len(self.service.store.runs()), 1)

    def test_private_versions_survive_the_initial_frozen_copy(self):
        bindings={"code_sha256":"c"*64,"parameters_sha256":"a"*64,"spec_sha256":"b"*64}
        self.service.store.put("private-cv-lineage",{"id":"entry-row","entry_id":"entry","workspace_id":"work","project_id":"project",
                              "paths":[str(self.source)],"bindings":bindings})
        state=self.approve()
        self.api.advance(state["id"])
        run=self.service.store.runs()[0]
        self.assertEqual(run["private_cv_versions"],[{"entry_id":"entry",**bindings}])
        self.assertEqual(run["private_cv_entries"],["entry"])

    def change_policy(self, **changes):
        project = self.service.store.get('project', 'project')
        return self.service.register_project({**project, 'policy': {**project['policy'], **changes}})

    def test_review_and_dispatch_allow_unrelated_project_edits(self):
        review = self.api.preview(self.body)
        project = self.change_policy(engines=['trajectory.density', 'gpumd.md'], max_seconds=90,
                                     input_roots=[str(self.root), str(self.root / 'new')])
        state = self.api.confirm({'plan': self.body, 'snapshot_sha256': review['snapshot_sha256']})
        self.assertEqual(state['project_policy_sha256'], sha(encoded(project['policy'])))
        self.change_policy(environments=['another', 'cpu'], max_concurrent=3)
        self.source.unlink()
        self.assertEqual(self.finish(state['id'])['status'], 'passed')

    def test_current_original_roots_and_limits_are_checked_again_at_launch(self):
        original = self.service.store.get('project', 'project')['policy']
        for revision, policy, reason in (
                (2, {'input_roots': [str(self.root / 'other')]}, 'currently authorized roots'),
                (3, {'max_seconds': 29}, 'Duration exceeds'),
                (4, {'engines': []}, 'Engine is not authorized'),
                (5, {'environments': []}, 'Environment is not authorized')):
            with self.subTest(policy=policy):
                self.change_policy(**original)
                self.body['revision'] = revision
                state = self.approve()
                self.api.advance(state['id'])
                run_id = self.api.status({'task_id': 'task', 'execution_id': state['id']})['nodes']['first']['run_id']
                self.assertEqual(self.service.store.run(run_id)['status'], 'queued')
                self.change_policy(**policy)
                done = self.finish(state['id'])
                self.assertIn(reason, done['nodes']['first']['reason'])
                self.assertNotIn('launch_claim', self.service.store.run(run_id))

    def test_out_of_scope_symlink_cannot_redirect_reviewed_input(self):
        with tempfile.TemporaryDirectory() as another:
            replacement = Path(another) / 'copy.xyz'
            replacement.write_bytes(self.source.read_bytes())
            alias = self.root / 'alias.xyz'
            alias.symlink_to(self.source)
            self.body['parameters']['file'] = str(alias)
            state = self.approve()
            alias.unlink()
            alias.symlink_to(replacement)
            done = self.finish(state['id'])
            self.assertIn('currently authorized roots', done['nodes']['first']['reason'])
            self.assertEqual(self.service.store.runs(), [])

    def test_historical_snapshot_keeps_original_input_grant_semantics(self):
        for revision, allowed in ((2, True), (3, False)):
            with self.subTest(allowed=allowed):
                project = self.change_policy(input_roots=[str(self.root)])
                self.body['revision'] = revision
                historical = self.api.preview(self.body)['snapshot']
                del historical['dispatch_authorization_schema']
                historical['project_policy_sha256'] = sha(encoded(project['policy']))
                for step in historical['steps']:
                    step.pop('entry', None)
                    step.pop('components', None)
                    step['version'] = tool_identity(step['tool'], step['environment'])
                with patch('studio_worker.workspace.roadmap_execution.compile_graph', return_value=historical):
                    state = self.api.confirm({'plan': self.body, 'snapshot_sha256': sha(encoded(historical))})
                self.change_policy(input_roots=[str(self.root if allowed else self.root / 'other')], max_seconds=90)
                done = self.finish(state['id'])
                self.assertEqual(done['status'], 'passed' if allowed else 'failed')
                if not allowed:
                    self.assertIn('currently authorized roots', done['nodes']['first']['reason'])

    def test_partial_output_allows_data_edge_but_blocks_explicit_success_dependency(self):
        exe = partial_md(self.root, self.body, self.source, invalid_thermo=True)
        ordered = copy.deepcopy(self.graph['steps'][0])
        ordered.update(id='ordered', depends_on=['md'], outputs=[{'resource': 'ordered-result', 'port': 'density'}])
        self.graph['steps'].append(ordered)
        self.graph['outputs'].append('ordered-result')
        self.graph['resources'].append({'id': 'ordered-result', 'label': 'Ordered result', 'basis': 'user'})
        self.service.register_environment({'id': 'cpu', 'name': 'CPU', 'executables': {'python': sys.executable, 'gpumd': str(exe)}})
        self.change_policy(engines=['trajectory.density', 'gpumd.md'])
        state = self.approve()
        done = self.finish(state['id'])
        md, density, ordered = (done['nodes'][key] for key in ('md', 'first', 'ordered'))
        self.assertEqual((md['status'], md['run_status'], md['exit']['exit_code']), ('failed', 'succeeded', 0))
        self.assertEqual(md['outputs']['trajectory']['status'], 'observed')
        self.assertEqual(md['outputs']['thermodynamics']['status'], 'invalid')
        self.assertEqual(md['outputs']['thermodynamics']['sha256'], file_identity(md['outputs']['thermodynamics']['path'])['sha256'])
        self.assertEqual(density['consumed'][0]['producer'], {'step_id': 'md', 'port': 'trajectory', 'run_id': md['run_id']})
        self.assertEqual(ordered['status'], 'blocked')
        self.assertEqual([goal['status'] for goal in done['goals']], ['passed', 'unavailable', 'unavailable'])

    def test_consumer_launch_checks_original_producer_bytes_after_staging(self):
        exe = partial_md(self.root, self.body, self.source)
        self.service.register_environment({'id': 'cpu', 'name': 'CPU', 'executables': {'python': sys.executable, 'gpumd': str(exe)}})
        self.change_policy(engines=['trajectory.density', 'gpumd.md'])
        state = self.approve()
        for _ in range(200):
            self.api.advance(state['id'])
            pending = self.service.store.get('roadmap-state', state['id'])
            consumer_id = pending['nodes']['first'].get('run_id')
            if consumer_id:
                break
            self.service.tick()
            time.sleep(.03)
        else:
            self.fail('Expected the consumer to stage an observed trajectory')
        run = self.service.store.run(consumer_id)
        self.assertEqual(run['status'], 'queued')
        Path(pending['artifacts']['trajectory']['path']).write_text('Producer bytes changed after staging')
        done = self.finish(state['id'])
        self.assertIn('Bound input changed', done['nodes']['first']['reason'])
        self.assertNotIn('launch_claim', self.service.store.run(consumer_id))
