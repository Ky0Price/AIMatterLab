"""Use fixture schedulers and releases to exercise the actual resource tool API."""
import base64
from copy import deepcopy
import hashlib
from itertools import product
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import unittest
from unittest.mock import patch
from linux_capabilities import fixture_ssh_identity, workspace_isolation_limitation

from studio_worker.compute.service import Service
from studio_worker.compute.ssh_service import scheduler_profile
from studio_worker.tools.resource_tools import SETUP, ResourceTools, execution_skill, resolve_invocation
from studio_worker.tools import resource_tool_git
from studio_worker.tools.resource_tool_manifest import file_receipt
from studio_worker.transport.routes import dispatch


def sha(value):
    return hashlib.sha256(value).hexdigest()


@unittest.skipUnless(os.name == 'posix', 'Linux same-host scheduler fixture')
class ResourceToolsTest(unittest.TestCase):
    def setUp(self):
        from test_cluster_roadmap import IsolatedSchedulerTransport
        from studio_worker.workspace import resource_workspace
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        service = Service(self.root/'worker',schedule=False)
        self.service = service
        service.installation_catalog_root = self.root/'account-installed-tools'
        self.addCleanup(service.store.db.close)
        self.addCleanup(service.close)
        service.ssh_service_mode=True
        (service.root/'ssh-service.json').write_text(json.dumps({'schema_version':1,'profile_id':'tool-fixture','role':'ssh-login-service'}))
        for target in ('studio_worker.compute.ssh_service.identity','studio_worker.workspace.resource_workspace.identity'):
            substitute = patch(target,fixture_ssh_identity)
            substitute.start()
            self.addCleanup(substitute.stop)
        self.scheduler = IsolatedSchedulerTransport(self.root,'slurm')
        self.scheduler.install_command('sbatch', f'''[ "$#" -eq 2 ] && [ "$1" = --parsable ] && [ "$2" = job.sh ] || exit 2
printf '%s\\t%s\\n' "$$" "$PWD" >> {shlex.quote(str(self.scheduler.calls))}
/bin/bash -- "$2" >/dev/null 2>&1 || true
printf '%s;fixture\\n' "$$"
''')
        service.clusters.transport=lambda profile:self.scheduler
        workspace = self.root/'confirmed space'
        for name in ('software','workfile'):
            (workspace/name).mkdir(parents=True)
        self.workspace = workspace
        resource,profile,account,host = resource_workspace._actual_resource(service)
        self.source = {'resource_id':resource,'workspace_id':resource_workspace._digest(resource,str(workspace))}
        resource_workspace.register(service,{**self.source,'profile_id':profile,'root':str(workspace),'account':account,'host_identity':host})
        scheduler_profile(service,{'id':'slurm1','name':'Fixture scheduler','scheduler':'slurm','queue':'short',
            'environment':{'executables':{'python':sys.executable}},'limits':{'cpus':1,'gpus':0,'memory_mb':1024},
            'remote_root':str(self.root/'unused'),'read_roots':[str(self.root)]})
        self.before_project=self.call('list',self.source)
        service.register_project({'id':'research','name':'Fixture project','policy':{'input_roots':[str(workspace/'workfile')],
            'engines':['installation.check'],'clusters':['slurm1'],'environments':[],'max_seconds':30}})
        self.script = b'#!/bin/sh\n#SBATCH --time=1\nprintf \'{"result":"ok"}\\n\' > "$1"\n'
        self.definition = {'id':'example','name':'JSON example','version':'1.0','source':{'kind':'binary',
            'filename':'example.sh','executable':'example.sh','sha256':sha(self.script)},'interpreter':'bash',
            'argv':['{output:report}'],'inputs':{},'outputs':{'report':{'filename':'report.json','format':'json'}},
            'test':{'inputs':{},'max_seconds':10,'outputs':{'report':{'json_keys':['result'],'contains':'ok'}}}}

    def call(self, op, data, admin=True):
        return dispatch(self.service,'POST','/api/resource-tools/'+op,data,admin=admin)

    def plan(self, route, definition=None, request_id='fixture-01', **extra):
        return self.call('plan',{**self.source,'request_id':request_id,'route':route,
            'manifest':definition or self.definition,'project_id':'research','cluster_id':'slurm1',
            'environment_id':'cluster:slurm1',**extra})

    def ref(self, row):
        return {'resource_id':self.source['resource_id'],'setup_id':row['id']}

    def start(self, row):
        self.call('start',{**self.ref(row),'revision':row['revision'],'plan_sha256':row['plan_sha256']})

    def wait(self, row, statuses, timeout=10):
        deadline = time.monotonic()+timeout
        while time.monotonic()<deadline:
            latest = self.call('status',self.ref(row))
            if latest['status'] in statuses:
                return latest
            for phase in ('build','test'):
                run = latest.get(phase,{})
                if run.get('status') in ('queued','running','unknown'):
                    self.service.clusters.poll(run['run_id'])
            time.sleep(0.03)
        receipt=self.service.store.get(SETUP,row['id'])
        diag={}
        for phase in ('build','test'):
            if phase in receipt:
                run=self.service.clusters.raw(receipt[phase]['run_id'])
                directory=Path(run['remote_directory'])
                diag[phase]={'status':run['status'],'error':run.get('error'),'files':[
                    (name,(directory/name).read_text(errors='replace')[:1200])
                    for name in ('validation.stderr','console.log','exit.json') if (directory/name).is_file()]}
        self.fail((receipt['status'],diag))

    def wait_for_activation(self, setup, timeout=10):
        limitation = workspace_isolation_limitation()
        receipt = self.wait(setup, ('active', 'failed'), timeout)
        if limitation:
            self.assertEqual(receipt['status'], 'failed', receipt)
            self.assertIn(receipt['stage'], ('build', 'test'), receipt)
            directory = Path(receipt[receipt['stage']]['directory'])
            self.assertEqual(json.loads((directory/'exit.json').read_text())['exit_code'], 125)
            self.assertIn('confinement is unavailable', (directory/'validation.stderr').read_text())
            self.skipTest(limitation)
        return receipt

    def submission_count(self):
        return len(self.scheduler.calls.read_text().splitlines()) if self.scheduler.calls.is_file() else 0

    def test_queue_qe_refuses_changed_executable_before_test_submission(self):
        from studio_worker.tools.magus_queue_recipes import recipes
        work=self.workspace/'workfile';pw=self.root/'pw.x';pw.write_bytes(b'review only');pw.chmod(0o700)
        scheduler_profile(self.service,{'id':'qetest','name':'CPU test','scheduler':'slurm','queue':'short','environment':{'executables':{'python':sys.executable,'pw':str(pw),'bwrap':'/usr/bin/true'}},'limits':{'cpus':1,'gpus':0,'memory_mb':1024},'remote_root':str(self.root/'unused'),'read_roots':[str(work)]})
        p=self.service.store.get('project','research');p['policy'].update(clusters=['qetest'],max_seconds=120);self.service.register_project(p);row=next(r for r in recipes(work) if r['id']=='magus-calculate-qe')
        for f in row['test']['inputs'].values():Path(f['path']).write_bytes(b'never run')
        plan=self.call('plan',{**self.source,'request_id':'review-qe-01','route':'custom','manifest':row,'project_id':'research','cluster_id':'qetest','environment_id':'cluster:qetest'});self.assertEqual(plan['magus_qe']['sha256'],sha(pw.read_bytes()));pw.write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError,'pw.x changed'):self.start(plan)
        self.assertEqual(self.submission_count(),0)

    def test_queue_training_refuses_a_changed_trainer_before_submit(self):
        from studio_worker.tools.magus_queue_recipes import recipes, TRAIN_RECIPE
        root=self.workspace/'workfile';trainer=self.root/'nep';trainer.write_bytes(b'not executed');trainer.chmod(0o700)
        scheduler_profile(self.service,{'id':'train1','name':'GPU fixture','scheduler':'slurm','queue':'gpu',
            'environment':{'executables':{'python':sys.executable,'nep':str(trainer)}},'limits':{'cpus':1,'gpus':1,'memory_mb':1024},
            'remote_root':str(self.root/'unused'),'read_roots':[str(root)]})
        p=self.service.store.get('project','research');p['policy'].update(clusters=['train1'],max_seconds=90);self.service.register_project(p)
        row=next(r for r in recipes(root) if r['id']==TRAIN_RECIPE)
        for f in row['test']['inputs'].values():Path(f['path']).write_bytes(b'never run')
        draft=self.call('plan',{**self.source,'request_id':'review-train-01','route':'custom','manifest':row,
             'project_id':'research','cluster_id':'train1','environment_id':'cluster:train1'})
        self.assertEqual(draft['magus_trainer']['sha256'],sha(trainer.read_bytes()))
        trainer.write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError,'trainer changed'):self.start(draft)
        self.assertEqual(self.submission_count(),0)

    def test_scientific_job_does_not_accept_an_onboarding_job_or_nonadmin_request(self):
        rid='a'*24
        self.service.store.put('cluster-run',{'id':rid,'project_id':'research','cluster_id':'slurm1',
            'bound_invocation':{'owner':{**self.source,'kind':'configuration-test'}}})
        operation={**self.source,'run_id':rid,'action':'submit'}
        with self.assertRaises(PermissionError):self.call('magus-job-action',operation,admin=False)
        with self.assertRaisesRegex(PermissionError,'scientific job belongs'):self.call('magus-job-action',operation)
        self.assertEqual(self.call('list',self.source)['magus_recent'],[])
        self.assertEqual(self.submission_count(),0)

    def test_magus_setup_scope_feeds_one_conversation_draft_without_dispatch(self):
        # Seed a synthetic activation receipt, not a claimed installation or scientific test.
        from studio_worker.tools.resource_tools import ACTIVE, environment_hash
        from studio_worker.tools.resource_tool_manifest import fingerprint, file_receipt
        owner = fingerprint(['codex','trial-one']); other = fingerprint(['codex','trial-two'])
        recipe = next(r for r in self.before_project['magus_recipes'] if r['id']=='magus-doctor')
        engine = 'private.'+recipe['id']; fixture_id='1'*64
        cluster = self.service.store.get('cluster','slurm1')
        original=self.service.store.get('project','research'); policy=original['policy']
        origin={'owner':other,'workflow':'resource-tool','workspaceId':self.source['workspace_id'],'target':'cluster','targetId':'slurm1'}
        setup_id='workflow-scope-setup-fixture'; self.service.register_project({'id':setup_id,'name':setup_id,'conversation_scope':origin,'policy':policy})
        scope={**origin,'workflow':'science-fixture','owner':owner,'conversation':{'provider':'codex','thread_id':'trial-one'}}
        project='workflow-scope-science-fixture'; self.service.register_project({'id':project,'name':project,'conversation_scope':scope,'policy':{**policy,'engines':[engine],'max_seconds':None}})
        exe=file_receipt(sys.executable); driver=file_receipt(recipe['source']['executable'])
        version={'executable':exe['path'],'executable_sha256':exe['sha256'],'files':{driver['path']:driver['sha256']},'tool_executable':driver['path']}
        self.service.store.put(ACTIVE,{'id':fixture_id,**self.source,'engine':engine,'manifest':recipe,'version':version,
            'target':{'project_id':setup_id,'cluster_id':'slurm1','scheduler':'slurm','environment_id':'cluster:slurm1','queue':'short'},
            'activated_at':1,'catalogue_sha256':'2'*64,'environment_sha256':environment_hash(cluster),'command_prefix':[exe['path'],driver['path']]})
        query={**self.source,'magus_project_id':project,'conversation_owner':owner}
        allowed=self.call('list',query)['magus_jobs'];self.assertEqual([(r['activation_id'],r['project_id']) for r in allowed],[(fixture_id,project)])
        self.assertEqual(self.call('list',{**query,'conversation_owner':other})['magus_jobs'],[])
        args={**self.source,'activation_id':fixture_id,'project_id':project,'cluster_id':'slurm1','environment_id':'cluster:slurm1','request_id':'draft-fixture','name':'Fixture only','resources':{'cpus':1,'gpus':0,'memory_mb':128},'inputs':{},'parameters':{},'max_seconds':None,'conversation_owner':owner}
        with self.assertRaises(PermissionError):self.call('magus-job',{**args,'conversation_owner':other})
        run=self.call('magus-job',args);self.assertEqual(run['status'],'draft');self.assertEqual(run['project_id'],project);self.assertEqual(run['bound_invocation']['owner']['conversation_owner'],owner)
        self.assertNotIn('#SBATCH --time=',run['script']);self.assertEqual(self.call('magus-job',args)['id'],run['id'])
        self.assertEqual(self.call('list',query)['magus_recent'][0]['id'],run['id']);self.assertEqual(self.call('list',{**query,'conversation_owner':other})['magus_recent'],[])
        for action in ('submit','cancel','result','restart'):
            with self.assertRaisesRegex(PermissionError,'another conversation'):self.call('magus-job-action',{**self.source,'project_id':project,'conversation_owner':other,'run_id':run['id'],'action':action})
        self.assertEqual(self.submission_count(),0)

    def test_scientific_cancel_checks_the_original_scheduler_identity_and_does_not_resend(self):
        rid='c'*24;job='4071';clusters=self.service.clusters
        profile=self.service.store.get('cluster','slurm1');folder=self.workspace/'workfile'/rid;folder.mkdir()
        run={'id':rid,'kind':'cluster-run','status':'queued','project_id':'research','cluster_id':'slurm1','job_id':job,
             'job_name':'gss-'+rid,'directory':str(folder),'remote_directory':str(folder),'nonce':'isolated-receipt',
             'cluster_snapshot':profile,'bound_invocation':{'owner':{**self.source,'kind':'magus-job'},'root':str(folder.parent)}}
        self.service.store.put('cluster-run',run);marker=self.root/'cancelled.txt'
        self.scheduler.install_command('squeue',f"printf '%s|PENDING|%s\\n' '{job}' 'gss-{rid}'")
        self.scheduler.install_command('scancel',f"printf '%s\\n' \"$1\" >> {shlex.quote(str(marker))}")
        payload={**self.source,'run_id':rid,'action':'cancel'}
        self.assertTrue(self.call('magus-job-action',payload)['cancellation']['signal_sent'])
        repeated=self.call('magus-job-action',payload)
        self.assertTrue(repeated['cancellation']['signal_sent'])
        self.assertEqual(marker.read_text().splitlines(),[job]);self.assertEqual(self.submission_count(),0)
    def test_temporary_postprocessor_requires_activation_and_project_permission_before_graph_review(self):
        from studio_worker.workspace.roadmap_execution import RoadmapExecutions
        task_id, step_id, project_id = 'temporary-test', 'summarize', 'research'
        program = self.root/'summary.py'
        program.write_text("from pathlib import Path\nimport sys\nPath(sys.argv[2]).write_text(Path(sys.argv[1]).read_text().upper())\n")
        manifest = {'id':'temporary-summary','name':'Uppercase text','version':'1',
                    'description':f'Temporary workflow post-processing · {task_id} · {step_id}',
                    'source':{'kind':'installed','executable':str(program)},'interpreter':'python',
                    'argv':['{input:source}','{output:summary}'],
                    'inputs':{'source':{'filename':'source.txt','format':'text'}},
                    'outputs':{'summary':{'filename':'summary.txt','format':'text'}},
                    'test':{'inputs':{'source':{'text':'example'}},'outputs':{'summary':{'sha256':sha(b'EXAMPLE')}},'max_seconds':30}}
        input_file = self.workspace/'workfile'/'data.txt'
        input_file.write_text('actual input')
        step = {'id':step_id,'label':'Summarize','tool':'other.summary','inputs':[{'port':'source','resource':'data'}],
                'outputs':[{'port':'summary','resource':'result'}]}
        plan = {'task_id':task_id,'name':'Temporary tool','original_request':'Summarize source','revision':1,
                'roadmap':{'schema_version':1,'inputs':['data'],'outputs':['result'],'steps':[step],
                           'resources':[{'id':'data','label':'Source','field':'file'},{'id':'result','label':'Summary'}]},
                'parameters':{'file':str(input_file)},'target':{'cluster_id':'slurm1','project_id':project_id,
                'gpu':0,'resources':{'cpus':1,'gpus':0,'memory_mb':32},'max_seconds':30,'conversation':{'provider':'codex','thread_id':'postprocess'}}}
        executor = RoadmapExecutions(self.service)
        self.assertEqual(executor.preview(plan)['missing_tools'][0]['reason'],'unsupported_graph_tool')
        draft = self.plan('custom',manifest)
        self.assertEqual(self.submission_count(),0)
        self.start(draft)
        active = self.wait_for_activation(draft)
        self.assertEqual(active['status'],'active',active)
        self.assertEqual(active['manifest']['description'],manifest['description'])
        self.assertEqual(active['target']['project_id'],project_id)
        self.assertEqual(active['test']['outputs']['summary']['sha256'],sha(b'EXAMPLE'))
        step['tool'] = 'private.' + active['manifest']['id']
        with self.assertRaises(PermissionError):
            executor.preview(plan)
        project = self.service.store.get('project',project_id)
        project['policy']['engines'].append(step['tool'])
        self.service.register_project(project)
        snapshot = executor.preview(plan)['snapshot']
        self.assertEqual(snapshot['steps'][0]['entry']['activation_id'], active['activation_id'])
        plan['roadmap']['steps'].append({**step,'id':'unavailable','tool':'other.analysis',
                                        'outputs':[{'port':'summary','resource':'other-result'}]})
        plan['roadmap']['resources'].append({'id':'other-result','label':'Other result'})
        plan['roadmap']['outputs'].append('other-result')
        partial = executor.preview(plan)
        self.assertEqual(partial['verified_steps'][0]['activation_id'], active['activation_id'])
        self.assertEqual(partial['missing_tools'][0]['step_id'], 'unavailable')
        self.assertNotIn('snapshot_sha256', partial)
        self.assertEqual(self.submission_count(),1)

    def test_activation_requires_a_confined_allocation_and_verified_outputs(self):
        protected = self.root/'outside-allocation'
        script = self.root/'check.sh'
        script.write_text("set -e\nprintf changed > " + shlex.quote(str(protected)) +
                          "\nprintf '{\"result\":\"ok\"}\\n' > \"$1\"\n")
        definition = deepcopy(self.definition)
        definition['source'] = {'kind':'installed','executable':str(script)}
        setup = self.plan('custom', definition)
        self.start(setup)
        receipt = self.wait(setup, ('active', 'failed'))
        self.assertEqual(receipt['status'], 'failed', receipt)
        self.assertEqual(receipt['stage'], 'test', receipt)
        self.assertFalse(protected.exists())
        directory = Path(receipt['test']['directory'])
        exit_code = json.loads((directory/'exit.json').read_text())['exit_code']
        if workspace_isolation_limitation():
            self.assertEqual(exit_code, 125)
            self.assertIn('confinement is unavailable', (directory/'validation.stderr').read_text())
        else:
            self.assertNotIn(exit_code, (0, 125))
            self.assertIn('outside-allocation', (directory/'console.log').read_text())
        self.assertFalse((directory/'simulation/report.json').exists())
        self.assertNotIn('activation_id', receipt)

    def test_first_project_can_see_registered_scheduler_before_any_authorization_exists(self):
        self.assertEqual(self.before_project['targets'],[])
        self.assertEqual(self.before_project['workfile_root'],str(self.workspace/'workfile'))
        self.assertEqual(self.before_project['schedulers'],
            [{'id':'slurm1','name':'Fixture scheduler','scheduler':'slurm','queue_targets':False,'queue':'short'}])
        authorized=self.call('list',self.source)
        self.assertEqual([row['cluster_id'] for row in authorized['targets']],['slurm1'])

    def test_conversation_tool_scope_checks_exact_input_files_before_queue_test(self):
        first = self.workspace/'workfile'/'chat-one'
        second = self.workspace/'workfile'/'chat-two'
        for folder in (first,second):
            folder.mkdir()
            (folder/'input.txt').write_text(folder.name)
        external = self.root/'designated.txt'
        external.write_text('designated')
        project = {'id':'workflow-scope-tool-fixture', 'name':'Tool fixture',
                   'conversation_scope':{'owner':'owner-one','workflow':'resource-tool','workspaceId':self.source['workspace_id'],
                                         'resourceId':'ssh:fixture','testInputFiles':[str(external)]},
                   'policy':{'engines':['installation.check'],'clusters':['slurm1'],'environments':[],
                             'input_roots':[str(first)],'max_seconds':30}}
        self.service.register_project(project)
        definition = deepcopy(self.definition)
        definition['inputs'] = {'example':{'format':'text','filename':'input.txt'}}
        def plan_input(file, request_id):
            definition['test']['inputs'] = {'example':{'path':str(file)}}
            return self.plan('custom',definition,request_id,project_id=project['id'],conversation_owner='a'*64)
        with self.assertRaisesRegex(ValueError,'outside the authorized roots'):
            plan_input(second/'input.txt','foreign-file')
        self.assertEqual(plan_input(first/'input.txt','own-input')['conversation_owner'],'a'*64)
        self.assertEqual(plan_input(external,'exact-file')['status'],'planned')
        self.assertEqual(self.submission_count(),0)

    def test_scientific_tool_activation_can_run_in_another_authorized_conversation(self):
        common = {'workspaceId':self.source['workspace_id'],'resourceId':'ssh:fixture','target':'cluster','targetId':'slurm1'}
        def project(name,engine,owner,workflow,**extra):
            data = {'name':name,'id':'workflow-scope-'+name, 'conversation_scope':{**common,**extra,'owner':owner,'workflow':workflow},
                    'policy':{'engines':[engine],'clusters':['slurm1'],'environments':[],
                              'input_roots':[str(self.workspace/'workfile'/name)],'max_seconds':30}}
            return self.service.register_project(data)['id']
        origin = project('setup','installation.check','owner-one','resource-tool')
        script=self.root/'example.sh'
        script.write_bytes(self.script)
        definition={**self.definition,'source':{'kind':'installed','executable':str(script)}}
        draft=self.plan('custom',definition,project_id=origin)
        self.start(draft)
        active=self.wait_for_activation(draft)
        self.assertEqual(active['status'],'active',active)
        args={'cluster_id':'slurm1','environment_id':'cluster:slurm1','activation_id':active['activation_id']}
        tool_id='private.example'
        def resolve(scope):
            return resolve_invocation(self.service,tool_id,{},project_id=scope,**args)
        self.assertEqual(resolve(project('other',tool_id,'owner-two','run'))['activationId'],active['activation_id'])
        self.assertIsNone(resolve(project('different-workspace',tool_id,'owner-one','run',workspaceId='b'*64)))
        self.assertIsNone(resolve(project('other-engine','installation.check','owner-one','run')))
        consumer=project('same-chat',tool_id,'owner-one','run')
        result=resolve(consumer)
        self.assertEqual(result['execution_project_id'],consumer)
        self.assertEqual(result['target']['project_id'],consumer)
        self.assertNotIn('project_id',result['test_target'])

    def test_other_worker_and_workspace_use_installed_tool_with_consumer_inputs_and_queue(self):
        from studio_worker.workspace import resource_workspace
        from studio_worker.tools.resource_tool_manifest import fingerprint
        owner={'provider':'codex','thread_id':'consumer'}
        original=self.service
        original.installation_scheduler_ids={'slurm':['research-cluster',['controller']]}
        script=self.root/'echo-file.sh'
        script.write_text('cat "$1" > "$2"\n')
        definition={**self.definition,'source':{'kind':'installed','executable':str(script)},'argv':['{input:data}','{output:out}'],
                    'inputs':{'data':{'filename':'input.txt','format':'text'}},'outputs':{'out':{'filename':'out.txt','format':'text'}},
                    'test':{'inputs':{'data':{'text':'private-original-fixture'}},'max_seconds':10,
                            'outputs':{'out':{'contains':'private-original-fixture'}}}}
        initial=self.plan('custom',definition)
        self.start(initial)
        active=self.wait_for_activation(initial)
        peer=Service(self.root/'peer-service',schedule=False)
        self.addCleanup(peer.store.db.close)
        self.addCleanup(peer.close)
        peer.ssh_service_mode=True
        peer.installation_catalog_root=original.installation_catalog_root
        peer.installation_scheduler_ids={'slurm':['research-cluster',['controller']]}
        (peer.root/'ssh-service.json').write_text(json.dumps({'schema_version':1,'profile_id':'peer-profile','role':'ssh-login-service'}))
        peer.clusters.transport=lambda profile:self.scheduler
        other=self.root/'another-root'
        for child in ('software','workfile'):
            (other/child).mkdir(parents=True)
        resource,profile,account,host=resource_workspace._actual_resource(peer)
        workspace_id=resource_workspace._digest(resource,str(other))
        ref={'resource_id':resource,'workspace_id':workspace_id}
        resource_workspace.register(peer,{**ref,'profile_id':profile,'account':account,'root':str(other),'host_identity':host})
        scheduler_profile(peer,{'id':'peer-slurm','name':'Peer scheduler','scheduler':'slurm','queue':'other-queue',
            'environment':{'executables':{'python':sys.executable},'variables':{'OMP_NUM_THREADS':'1'}},
            'limits':{'cpus':1,'gpus':0,'memory_mb':1024},'remote_root':str(self.root/'unused-peer'),'read_roots':[str(other)]})
        listed=ResourceTools(peer).list(ref)['installations']
        self.assertEqual([entry['activation_id'] for entry in listed],[active['activation_id']])
        self.assertNotIn('private-original-fixture',json.dumps(listed))
        session=resource_workspace.session(peer,{**ref,**owner,'date':'2026-12-06'},allocate=True)
        source=Path(session['path'])/'input.txt'
        source.write_text('consumer input')
        project=peer.register_project({'id':'workflow-scope-consumer','name':'Consumer','conversation_scope':{
            'workflow':'chat','owner':fingerprint(list(owner.values())),'conversation':owner,'target':'cluster',
            'targetId':'peer-slurm','workspaceId':workspace_id,'resourceId':'ssh:peer-profile'},
            'policy':{'engines':['private.example'],'gpus':[],'clusters':['peer-slurm'],'environments':[],
                      'input_roots':[str(self.root)],'max_seconds':20,'max_concurrent':1}})
        spec={'project_id':project['id'],'cluster_id':'peer-slurm','engine':'private.example','max_seconds':20,
              'resources':{'cpus':1,'gpus':0,'memory_mb':32},'inputs':{'input.txt':str(source)},'parameters':{},
              'idempotency_key':'consumer-installation-call'}
        producer=resource_workspace.session(original,{**self.source,'provider':'codex','thread_id':'original-chat','date':'2026-12-05'},allocate=True)
        private=Path(producer['path'])/'source.txt'
        private.write_text('private producer file')
        with self.assertRaisesRegex(PermissionError,'another conversation workspace'):
            dispatch(peer,'POST','/api/cluster/prepare',{'spec':{**spec,'inputs':{'input.txt':str(private)}}},admin=True)
        run=dispatch(peer,'POST','/api/cluster/prepare',{'spec':spec},admin=True)
        peer.clusters.validate(run['id'])
        peer.clusters.submit(run['id'])
        self.assertEqual(peer.clusters.poll(run['id'])['status'],'succeeded')
        raw=peer.clusters.raw(run['id'])
        self.assertEqual(raw['project_id'],project['id'])
        self.assertEqual(raw['resources']['queue'],'other-queue')
        self.assertFalse(raw['bound_invocation']['owner']['target_environment_tested'])
        self.assertEqual((Path(raw['remote_directory'])/'simulation'/'out.txt').read_text(),'consumer input')
        self.assertNotIn('private-original-fixture',json.dumps(raw))
        peer.installation_scheduler_ids={'slurm':['unrelated-cluster',['other-controller']]}
        self.assertEqual(ResourceTools(peer).list(ref)['installations'],[])
        with self.assertRaisesRegex(ValueError,'installation matches'):
            dispatch(peer,'POST','/api/cluster/prepare',{'spec':{**spec,'idempotency_key':'other-cluster'}},admin=True)

    def test_two_legacy_installations_run_in_one_current_cluster_workflow(self):
        from studio_worker.workspace import resource_workspace
        from studio_worker.workspace.roadmap_execution import RoadmapExecutions
        from studio_worker.tools.resource_tool_manifest import fingerprint
        owner={'provider':'codex','thread_id':'new-consumer'}
        self.service.installation_scheduler_ids={'slurm':['one-cluster',['controller']]}
        policy=deepcopy(self.service.store.get('project','research')['policy'])
        self.service.register_project({'id':'older-second','name':'Second old scope','policy':policy})
        for name,project,body,argv,ins,test_inputs in [
            ('first','research','printf first > "$1"',['{output:out}'],{},{}),
            ('second','older-second','cat "$1" > "$2"; printf second >> "$2"',['{input:data}','{output:out}'],
             {'data':{'filename':'in.txt','format':'text'}},{'data':{'text':'private-install-test'}})
        ]:
            script=self.root/(name+'.sh');script.write_text(body+'\n')
            manifest={'id':name,'name':name,'version':'1','source':{'kind':'installed','executable':str(script)},'interpreter':'bash',
                      'argv':argv,'inputs':ins,'outputs':{'out':{'filename':'out.txt','format':'text'}},
                      'test':{'inputs':test_inputs,'max_seconds':10,'outputs':{'out':{'min_bytes':1}}}}
            setup=self.plan('custom',manifest,'install-'+name,project_id=project)
            self.start(setup);self.assertEqual(self.wait_for_activation(setup)['status'],'active')
        current={'id':'workflow-scope-current','name':'Current','conversation_scope':{'workflow':'mixed','owner':fingerprint(list(owner.values())),
                 'resourceId':'ssh:current','workspaceId':self.source['workspace_id'],'target':'cluster','targetId':'slurm1'},
                 'policy':{**policy,'engines':['private.first','private.second']}}
        self.service.register_project(current)
        graph={'schema_version':1,'inputs':[],'outputs':['final'],'resources':[{'id':'mid','label':'Intermediate'},{'id':'final','label':'Final'}],
               'steps':[{'id':'make','label':'Make','tool':'private.first','inputs':[],'outputs':[{'port':'out','resource':'mid'}]},
                        {'id':'consume','label':'Consume','tool':'private.second','inputs':[{'port':'data','resource':'mid'}],'outputs':[{'port':'out','resource':'final'}]}]}
        plan={'task_id':'mixed','name':'Mixed','original_request':'Run both tools','revision':1,'roadmap':graph,'parameters':{},
              'target':{'cluster_id':'slurm1','project_id':current['id'],'gpu':0,'resources':{'cpus':1,'gpus':0,'memory_mb':32},
                        'max_seconds':15,'conversation':owner}}
        api=RoadmapExecutions(self.service)
        preview=api.preview(plan)
        session=resource_workspace.session(self.service,{**self.source,**owner,'date':'2026-12-06'},allocate=True)
        state=api.confirm({'plan':plan,'snapshot_sha256':preview['snapshot_sha256'],'workspace_receipt':session})
        for _ in range(8):
            api.advance(state['id']);state=api.status({'execution_id':state['id'],'task_id':'mixed'})
            for node in state['nodes'].values():
                if node.get('run_id'):self.service.clusters.poll(node['run_id'])
            if state['status']=='passed':break
        self.assertEqual(state['status'],'passed',state['nodes'])
        self.assertEqual(Path(state['goals'][0]['artifact']['path']).read_text(),'firstsecond')
        for node in state['nodes'].values():
            run=self.service.clusters.raw(node['run_id'])
            self.assertEqual(run['project_id'],current['id'])
            self.assertNotIn('private-install-test',json.dumps(run))

    def test_existing_classification_and_same_evidence_reuse(self):
        scripts = self.root/'existing'
        scripts.mkdir()
        for name in ('1.sh','2.sh'):
            (scripts/name).write_bytes(self.script)
        (scripts/'alias.sh').symlink_to(scripts/'1.sh')
        with self.assertRaises(PermissionError):
            self.call('discover',{**self.source,'directory':str(scripts)},admin=False)
        candidates = self.call('discover',{**self.source,'directory':str(scripts)})['candidates']
        self.assertEqual(len(candidates),1)
        candidate=candidates[0]
        self.assertEqual((candidate['scheduler'],candidate['count']),('slurm',2))
        definition=deepcopy(self.definition)
        definition['source']={'kind':'installed','executable':candidate['path']}
        pick={key:candidate[key] for key in ('path','sha256')}
        pending=self.plan('existing',definition,candidate=pick)
        with self.assertRaises(PermissionError):
            self.call('start',{**self.ref(pending),'revision':pending['revision'],'plan_sha256':pending['plan_sha256']},admin=False)
        self.assertEqual(self.submission_count(),0)
        self.start(pending)
        active=self.wait_for_activation(pending)
        self.assertEqual(active['status'],'active',active)
        self.assertEqual(active['test']['outputs']['report']['checks'],{key:'passed' for key in ('min_bytes','contains','json','json_keys')})
        skill=self.call('skill',self.ref(active))
        self.assertEqual(sha(skill['body'].encode()),skill['sha256'])
        invocation=resolve_invocation(self.service,'private.example',{},project_id='research',environment_id='cluster:slurm1',cluster_id='slurm1')
        self.assertEqual(invocation['outputs'],{'report':('report.json','json')})
        self.assertEqual(invocation['argv'][1:], [candidate['path'],'report.json'])
        self.assertIsNone(resolve_invocation(self.service,'private.example',{},project_id='research',environment_id='somewhere-else'))
        with self.assertRaises(PermissionError):
            self.call('status',{**self.ref(active),'resource_id':'f'*64})
        setup=self.plan('existing',definition,'fixture-02',candidate=pick,prior_run_id=active['test']['run_id'])
        self.start(setup)
        reused=self.wait(setup,('active','failed'))
        self.assertEqual(reused['status'],'active',reused)
        self.assertTrue(reused['test']['reused'])
        self.assertEqual(self.submission_count(),1)

        changed=deepcopy(definition)
        changed['test']['outputs']['report']['contains']='unobserved'
        setup=self.plan('existing',changed,'fixture-03',candidate=pick,prior_run_id=active['test']['run_id'])
        self.start(setup)
        failed=self.wait(setup,('active','failed'))
        self.assertEqual(failed['status'],'failed',failed)
        self.assertEqual(failed['test']['outputs']['report']['checks']['contains'],'failed')
        self.assertEqual(self.submission_count(),2)

    def test_discovery_reports_depth_and_time_limits_without_discarding_reviewed_scripts(self):
        from studio_worker.tools import resource_tool_sources as sources
        scripts=self.root/'scripts'
        leaf=scripts.joinpath(*('a','b','c','d','e'))
        leaf.mkdir(parents=True)
        (scripts/'submit').write_text('#SBATCH --time=1\nsrun vasp_std\n')
        (scripts/'setup.sh').write_text('echo setup\n')
        (leaf/'nested.sh').write_text('#!/bin/sh\necho deep\n')
        review=self.call('discover',{**self.source,'directory':str(scripts)})
        self.assertTrue(review['truncated'])
        self.assertEqual(review['limits_reached'],['directory_depth'])
        items={Path(row['path']).name:row for row in review['candidates']}
        self.assertEqual(set(items),{'submit','setup.sh'})
        self.assertEqual(items['submit']['sha256'],sha((scripts/'submit').read_bytes()))
        self.assertEqual(items['submit']['scheduler'],'slurm')
        with patch.object(sources,'SCAN_SECONDS',0):
            timeout=self.call('discover',{**self.source,'directory':str(scripts)})
        self.assertEqual(timeout['limits_reached'],['scan_time'])
        self.assertTrue(timeout['truncated'])
        self.assertEqual(self.submission_count(),0)

    def test_discovery_reports_oversized_scripts_only_when_supported_by_evidence(self):
        from studio_worker.tools import resource_tool_sources as sources
        scripts = self.root/'oversized-scripts'
        scripts.mkdir()
        (scripts/'ordinary-data').write_bytes(b'data\n'*sources.MAX_SCRIPT)
        (scripts/'binary').write_bytes(b'#!/bin/sh\n\0'+b'x'*sources.MAX_SCRIPT)
        (scripts/'keep.sh').write_text('#!/bin/sh\necho keep\n')
        oversized = (
            ('run.sh', b'#!/bin/sh\n#SBATCH --time=1\n'),
            ('run', b'#!/bin/sh\n#SBATCH --time=1\n'),
            ('slurm', b'  #SBATCH --time=1\n'),
            ('lsf', b'  #BSUB -W 1\n'),
            ('shebang', b'#!/bin/sh\n'),
        )
        def review():
            result = self.call('discover',{**self.source,'directory':str(scripts)})
            self.assertEqual([Path(row['path']).name for row in result['candidates']], ['keep.sh'])
            return result
        self.assertFalse(review()['truncated'])
        for name, header in oversized:
            with self.subTest(name=name):
                path = scripts/name
                path.write_bytes(header+b'#'*(sources.MAX_SCRIPT-len(header)-1)+'é\n'.encode())
                result = review()
                self.assertTrue(result['truncated'])
                self.assertEqual(result['limits_reached'], ['script_size'])
                path.unlink()
        self.assertEqual(self.submission_count(),0)

    def test_reused_tests_keep_the_original_output_digest_even_if_replacements_pass(self):
        script = self.root/'evidence-source.sh'
        script.write_bytes(self.script)
        cases = product((False, True), ('original', 'different_valid', 'different_invalid', 'legacy_receipt', 'later_edit'))
        for index, (explicit, output) in enumerate(cases):
            with self.subTest(explicit=explicit, output=output):
                definition = {**self.definition, 'version':f'1.{index}',
                              'source':{'kind':'installed','executable':str(script)}}
                first = self.plan('custom', definition, f'evidence-original-{index}')
                first_count = self.submission_count()
                self.start(first)
                active = self.wait_for_activation(first)
                self.assertEqual(active['status'], 'active', active)
                self.assertEqual(self.submission_count(), first_count + 1)
                original = active['test']
                report = Path(original['directory'])/'simulation'/'report.json'
                original_bytes = report.read_bytes()
                self.assertEqual(original['outputs']['report']['sha256'], sha(original_bytes))
                replacement = b'{"result":"ok","later_edit":1}\n'
                changed = {
                    'original':original_bytes,
                    'different_valid':replacement,
                    'different_invalid':b'{"result":"invalid","later_edit":1}\n',
                    'legacy_receipt':original_bytes,
                    'later_edit':original_bytes,
                }[output]
                report.write_bytes(changed)
                historical = original
                if output == 'legacy_receipt':
                    record = self.service.store.get(SETUP, first['id'])
                    historical = {key:value for key,value in original.items() if key != 'outputs'}
                    self.service.store.put(SETUP, {**record, 'test':historical})
                choice = {'prior_run_id':original['run_id']} if explicit else {}
                second = self.plan('custom', definition, f'evidence-reuse-{index}', **choice)
                edit_seen = []
                read_outputs = ResourceTools._used_outputs

                def read_then_edit(tools, current, run):
                    results = read_outputs(tools, current, run)
                    if (output == 'later_edit' and not edit_seen and current['id'] == second['id'] and
                            run['id'] == original['run_id']):
                        report.write_bytes(replacement)
                        edit_seen.append(run['id'])
                    return results

                with patch.object(ResourceTools, '_used_outputs', read_then_edit):
                    self.start(second)
                    finished = self.wait_for_activation(second)
                self.assertEqual(finished['status'], 'active', finished)
                test = finished['test']
                reused = output in ('original', 'later_edit')
                self.assertEqual(edit_seen, [original['run_id']] if output == 'later_edit' else [])
                self.assertEqual((test['reused'], test['run_id'] == original['run_id']), (reused, reused))
                self.assertEqual(test['outputs'], original['outputs'])
                self.assertEqual(report.read_bytes(), replacement if output == 'later_edit' else changed)
                self.assertEqual(self.submission_count(), first_count + 1 + (not reused))
                self.assertEqual(self.call('status', self.ref(first))['test'], historical)

    def test_release_fallback_resumes_partial_and_activates(self):
        definition=deepcopy(self.definition)
        definition['source']['url']='https://example.com/pinned-release.sh'
        with patch('studio_worker.tools.resource_tools.download',side_effect=ConnectionError('fixture network down')):
            setup=self.plan('fresh',definition)
            self.start(setup)
            row=self.wait(setup,('desktop_fallback','failed'))
            self.assertEqual(row['status'],'desktop_fallback',row)
        self.assertEqual(self.submission_count(),0)
        ticket={**self.ref(row),'sha256':sha(self.script),'size':len(self.script)}
        self.assertEqual(self.call('upload-offset',ticket),{'offset':0})
        offset=11
        chunk={**ticket,'offset':0,'chunk':base64.b64encode(self.script[:offset]).decode(),'chunk_sha256':sha(self.script[:offset])}
        self.assertEqual(self.call('upload-chunk',chunk),{'offset':offset})
        self.assertEqual(self.call('upload-chunk',chunk),{'offset':offset})
        self.assertEqual(self.call('upload-offset',ticket),{'offset':offset})
        with self.assertRaises(ValueError):
            self.call('upload-finish',ticket)
        self.call('upload-chunk',{**ticket,'offset':offset,'chunk':base64.b64encode(self.script[offset:]).decode(),
                                  'chunk_sha256':sha(self.script[offset:])})
        self.call('upload-finish',ticket)
        active=self.wait_for_activation(row)
        self.assertEqual(active['status'],'active',active)
        self.assertEqual(self.submission_count(),1)
        self.assertEqual((Path(active['install_root'])/'example.sh').read_bytes(),self.script)
        self.assertTrue((self.workspace/'software/.aimatterlab/tools/.git').is_dir())

    def test_selected_remote_file_and_actual_versioned_build(self):
        source = self.root/'source.sh'
        source.write_bytes(self.script)
        archive = self.root/'source.tar.gz'
        with tarfile.open(archive,'w:gz') as stream:
            stream.add(source,arcname='source.sh')
        payload = archive.read_bytes()
        definition=deepcopy(self.definition)
        definition['source']={'kind':'archive','filename':archive.name,'executable':'built.sh','sha256':sha(payload)}
        definition['build']={'steps':[{'command':'cp','args':['source.sh','built.sh']}],'max_seconds':12}
        setup=self.plan('custom',definition)
        self.start(setup)
        pending=self.wait(setup,('needs_file','failed'))
        self.assertEqual(pending['status'],'needs_file',pending)
        self.call('supply-remote',{**self.ref(pending),'revision':pending['revision'],'path':str(archive)})
        # The fixture runs two scheduler allocations before publishing activation.
        active=self.wait_for_activation(setup,timeout=10+definition['build']['max_seconds']+definition['test']['max_seconds'])
        self.assertEqual(active['status'],'active',active)
        self.assertEqual(active['build']['status'],'passed')
        self.assertEqual(self.submission_count(),2)
        self.assertEqual((Path(active['install_root'])/'built.sh').read_bytes(),self.script)

    def test_missing_git_installs_and_uses_the_pinned_resource_entrypoint(self):
        installed = shutil.which('git')
        self.assertIsNotNone(installed, 'Fixture requires a Git binary to put in a portable archive')
        archive=self.root/'git-portable.tar.gz'
        with tarfile.open(archive,'w:gz') as stream:
            stream.add(Path(installed).resolve(),arcname='bin/git')
        definition=deepcopy(self.definition)
        definition['source']['url']='https://example.org/example.sh'
        definition['git_bootstrap']={'kind':'archive','filename':archive.name,'executable':'bin/git',
            'sha256':sha(archive.read_bytes())}
        def destination(_url,path,expected):
            path.write_bytes(self.script)
            observed = file_receipt(path)
            self.assertEqual(observed['sha256'],expected)
            return observed
        original_run=resource_tool_git._run
        def no_module(command,**kwargs):
            if command[:2]==['/bin/bash','-lc']:
                raise FileNotFoundError('No site module in fixture')
            return original_run(command,**kwargs)
        with patch.object(resource_tool_git.shutil,'which',return_value=None), \
                patch.object(resource_tool_git,'_run',side_effect=no_module), \
                patch('studio_worker.tools.resource_tools.download',side_effect=destination):
            setup=self.plan('fresh',definition)
            self.start(setup)
            waiting=self.wait(setup,('needs_file','failed'))
            self.assertEqual(waiting['status'],'needs_file',waiting)
            self.assertEqual(waiting['supply'],'git')
            self.assertEqual(self.submission_count(),0)
            self.call('supply-remote',{**self.ref(waiting),'revision':waiting['revision'],'path':str(archive)})
            row=self.wait_for_activation(setup)
        self.assertEqual(row['status'],'active',row)
        persisted=self.service.store.get(SETUP,row['id'])
        self.assertEqual(persisted['git']['method'],'workspace-package')
        self.assertTrue(Path(persisted['git']['executable']).is_relative_to(self.workspace/'software/git'))
        registry=self.workspace/'software/.aimatterlab/tools'/(row['id']+'.json')
        self.assertEqual(json.loads(registry.read_text())['git']['executable'],persisted['git']['executable'])

    def test_unknown_scheduler_receipt_keeps_one_original_submission(self):
        launcher=self.root/'sbatch'
        launcher.write_text('#!/bin/sh\npwd >> '+shlex.quote(str(self.scheduler.calls))+'\nexit 1\n')
        source=self.root/'original.sh'
        source.write_bytes(self.script)
        definition=deepcopy(self.definition)
        definition['source']={'kind':'installed','executable':str(source)}
        setup=self.plan('custom',definition)
        self.start(setup)
        uncertain=self.wait(setup,('unknown','failed'))
        self.assertEqual(uncertain['status'],'unknown',uncertain)
        identifier=uncertain['test']['run_id']
        self.service.clusters.poll(identifier)
        for _ in range(10):
            current=self.call('status',self.ref(setup))
            self.assertEqual(current['test']['run_id'],identifier)
            time.sleep(0.02)
        self.assertEqual(self.submission_count(),1)

    def test_registered_python_entry_preserves_virtual_environment(self):
        runtime=self.root/'venv'
        subprocess.run([sys.executable,'-m','venv','--without-pip',str(runtime)],check=True,timeout=20)
        python=str(runtime/'bin/python')
        scheduler_profile(self.service,{'id':'slurm1','name':'Venv scheduler','scheduler':'slurm','queue':'short',
            'environment':{'executables':{'python':python}},'limits':{'cpus':1,'gpus':0,'memory_mb':1024},
            'remote_root':str(self.root/'unused'),'read_roots':[str(self.root)]})
        program=self.root/'venv-report.py'
        program.write_text('from pathlib import Path\nimport json, sys\nPath(sys.argv[1]).write_text(json.dumps({"prefix":sys.prefix}))\n')
        definition=deepcopy(self.definition)
        definition['source']={'kind':'installed','executable':str(program)}
        definition['interpreter']='python'
        definition['test']['outputs']={'report':{'contains':str(runtime),'json_keys':['prefix']}}
        setup=self.plan('custom',definition)
        self.start(setup)
        row=self.wait_for_activation(setup)
        self.assertEqual(row['status'],'active',row)
        invocation=resolve_invocation(self.service,'private.example',{},project_id='research',environment_id='cluster:slurm1')
        self.assertEqual(invocation['argv'][0],python)

    def test_activated_private_tool_feeds_a_scientific_node_across_worker_restart(self):
        from studio_worker.tools import trajectory_density
        from studio_worker.workspace import resource_workspace
        from studio_worker.workspace.group_contract import group_version
        from studio_worker.workspace.roadmap_execution import RoadmapExecutions
        fixture = ('1\nTime=1 Lattice="2 0 0 0 2 0 0 0 2" pbc="T T T" '
                   'Properties=species:S:1:pos:R:3\nH 0 0 0\n')
        program=self.root/'xyz.py'
        program.write_text('from pathlib import Path\nimport sys\nPath(sys.argv[1]).write_text(' + repr(fixture) + ')\n')
        definition={'id':'write-frames','name':'Private frame writer','version':'1',
                    'source':{'kind':'installed','executable':str(program),'sha256':file_receipt(program)['sha256']},'interpreter':'python',
                    'argv':['{output:frames}'],'inputs':{},'outputs':{'frames':{'filename':'frames.xyz','format':'extxyz'}},
                    'test':{'inputs':{},'max_seconds':10,'outputs':{'frames':{'sha256':sha(fixture.encode())}}}}
        owner={'provider':'codex','thread_id':'two-steps'}
        graph={'schema_version':1,'inputs':[],'outputs':['frames','series'],
               'resources':[{'id':'frames','label':'Frames'},{'id':'series','label':'Number density'}],
               'steps':[{'id':'write','label':'Create frames','tool':'private.write-frames','inputs':[],
                         'outputs':[{'port':'frames','resource':'frames'}]},
                        {'id':'analyze','label':'Analyze frames','tool':'trajectory.density',
                         'inputs':[{'port':'trajectory','resource':'frames'}],
                         'outputs':[{'port':'density','resource':'series'}]}]}
        plan={'task_id':'private-graph','name':'Resource tool workflow','original_request':'Calculate number density','revision':1,
              'roadmap':graph,'parameters':{},'target':{'cluster_id':'slurm1','project_id':'research',
                'gpu':0,'resources':{'cpus':1,'gpus':0,'memory_mb':32},'max_seconds':20,'conversation':owner}}
        executor=RoadmapExecutions(self.service)
        missing=executor.preview(plan)
        self.assertEqual(missing['missing_tools'],[{'step_id':'write','tool':'private.write-frames','reason':'tool_not_configured'}])
        self.assertEqual(self.submission_count(),0)
        initial_engines=dispatch(self.service,'GET','/api/engines',{},admin=True)
        self.assertIn('installation.check',initial_engines)
        self.assertNotIn('private.write-frames',initial_engines)
        self.assertNotIn('magus.generate',initial_engines)  # Local WSL registrations are not queue tools.

        onboarding={'package_id':'write-frames','package_version':sha(b'frame-writer-package'),
                    'manifest_sha256':sha(b'registered definition'),'source_commit':'a'*40,
                    'function_id':'structure.fixture','reference_test_case_id':'write-one-frame',
                    'entrypoint':definition['source']['sha256'],'support':{}}
        with self.assertRaisesRegex(ValueError,'exact checked-out source or installed entrypoint'):
            self.plan('custom',definition,onboarding={**onboarding,'entrypoint':'f'*64})
        setup=self.plan('custom',definition,onboarding=onboarding)
        self.assertEqual(setup['onboarding'],onboarding)
        self.assertEqual(self.submission_count(),0)
        with self.assertRaisesRegex(ValueError,'already has a different reviewed plan'):
            self.plan('custom',definition,onboarding={**onboarding,'package_version':'e'*64})
        self.start(setup)
        active=self.wait_for_activation(setup)
        self.assertEqual(active['status'],'active',active)
        self.assertEqual(active['test']['onboarding'],onboarding)
        self.assertIn(onboarding['package_version'],self.call('skill',self.ref(active))['body'])
        test_run=self.service.clusters.raw(active['test']['run_id'])
        self.assertEqual(test_run['bound_invocation']['version']['onboarding'],onboarding)
        self.assertIn('private.write-frames',dispatch(self.service,'GET','/api/engines',{},admin=True))
        with self.assertRaises(PermissionError):
            executor.preview(plan)
        project=self.service.store.get('project','research')
        project['policy']['engines']+=['private.write-frames','trajectory.density']
        self.service.register_project(project)

        standalone=executor.preview(plan)
        private=standalone['snapshot']['steps'][0]
        self.assertEqual(private['entry']['activation_id'], active['activation_id'])
        self.assertEqual(private['entry']['test_target']['environment_id'], 'cluster:slurm1')
        self.assertEqual(private['entry']['ports']['outputs'], {'frames':['frames.xyz','extxyz']})
        self.assertEqual(private['argv'][-2:], [str(program), 'frames.xyz'])

        group_definition = {'schema_version':1, 'id':'trajectory-pipeline', 'name':'Trajectory pipeline', 'inputs':[],
            'steps':[
                {'id':'write', 'tool_id':'write-frames', 'function_id':'structure.fixture',
                 'package_version':onboarding['package_version'], 'inputs':{}},
                {'id':'analyze', 'tool_id':'density', 'function_id':'density', 'package_version':'b'*64,
                 'inputs':{'trajectory':{'step_id':'write','port_id':'frames'}}},
            ], 'outputs':[{'id':'series','step_id':'analyze','port_id':'density'}]}
        text = json.dumps(group_definition)
        graph['tool_group'] = {'id':group_definition['id'], 'version':group_version(text)}
        plan['tool_group'] = {'definition_text':text, 'features':{
            'write':{key:onboarding[key] for key in ('function_id','package_version','source_commit','manifest_sha256')} | {
                'engine':'installation.check', 'command':['{python}','{entrypoint}','{frames}'],
                'entrypoint_sha256':onboarding['entrypoint'], 'inputs':{},
                'outputs':{'frames':{'type':'file','format':'extxyz'}}, 'parameters':{}, 'parameter_ids':[]},
            'analyze':{'engine':'trajectory.density', 'function_id':'density', 'package_version':'b'*64,
                'source_commit':'d'*40, 'manifest_sha256':'e'*64, 'entrypoint_sha256':file_receipt(trajectory_density.__file__)['sha256'],
                'command':['{python}','-I','{entrypoint}'], 'inputs':{'trajectory':{'type':'file','format':'extxyz'}},
                'outputs':{'density':{'type':'file','format':'density.csv'}}, 'parameters':{}, 'parameter_ids':[]},
        }}
        changed = deepcopy(plan)
        changed['tool_group']['features']['write']['command'][-1] = 'different.xyz'
        with self.assertRaisesRegex(ValueError, 'equivalent registered executable adapter'):
            executor.preview(changed)
        changed = deepcopy(plan)
        changed['tool_group']['features']['write']['outputs']['frames']['format'] = 'json'
        with self.assertRaisesRegex(ValueError, 'file ports differ'):
            executor.preview(changed)
        changed = deepcopy(plan)
        changed['tool_group']['features']['write']['entrypoint_sha256'] = 'f'*64
        self.assertEqual(executor.preview(changed)['missing_tools'][0]['step_id'],'write')
        preview=executor.preview(plan)
        grouped=preview['snapshot']['steps'][0]
        self.assertEqual(grouped['argv'], private['argv'])
        self.assertEqual(grouped['entry'], private['entry'])
        self.assertEqual(grouped['registered_function']['function_id'], 'structure.fixture')
        workspace=resource_workspace.session(self.service,{**self.source,'date':'2026-11-20',**owner},allocate=True)
        request={'plan':plan,'snapshot_sha256':preview['snapshot_sha256'],'workspace_receipt':workspace}
        state=executor.confirm(request)
        identifier=state['id']

        update=self.plan('custom',{**definition,'version':'2'},'fixture-update-02')
        self.start(update)
        newer=self.wait(update,('active','failed'))
        self.assertEqual(newer['status'],'active',newer)
        self.assertEqual(resolve_invocation(self.service,'private.write-frames',{},project_id='research')['activationId'],newer['activation_id'])

        executor.advance(identifier)
        state=executor.confirm(request)
        self.assertEqual(self.submission_count(),3)
        write_id=state['nodes']['write']['run_id']
        write=self.service.clusters.raw(write_id)
        self.assertEqual(write['bound_invocation']['version']['activation_id'],active['activation_id'])
        self.assertEqual(write['bound_invocation']['version']['onboarding'],onboarding)
        self.assertEqual(self.service.clusters.poll(write_id)['status'],'succeeded')

        # Only the worker database and the original scheduler survive.
        old=self.service
        old.close()
        old.store.db.close()
        reopened=Service(old.root,schedule=False)
        reopened.installation_catalog_root=self.root/'account-installed-tools'
        self.addCleanup(reopened.store.db.close)
        self.addCleanup(reopened.close)
        reopened.ssh_service_mode=True
        reopened.clusters.transport=lambda _profile:self.scheduler
        self.service=reopened
        executor=RoadmapExecutions(reopened)
        for _ in range(3):
            executor.advance(identifier)
        state=executor.status({'task_id':'private-graph','execution_id':identifier})
        self.assertEqual(state['nodes']['write']['run_id'],write_id)
        self.assertEqual(self.submission_count(),4)
        analysis=state['nodes']['analyze']['run_id']
        self.assertEqual(reopened.clusters.poll(analysis)['status'],'succeeded')
        for _ in range(3):
            executor.advance(identifier)
        done=executor.status({'task_id':'private-graph','execution_id':identifier})
        self.assertEqual(done['status'],'passed',done['nodes'])
        self.assertEqual(done['nodes']['analyze']['consumed'][0]['sha256'],sha(fixture.encode()))
        frames=next(goal['artifact'] for goal in done['goals'] if goal['resource']=='frames')
        self.assertEqual(frames['sha256'],sha(fixture.encode()))
        self.assertTrue(Path(frames['path']).is_relative_to(Path(workspace['path'])))
        self.assertEqual(self.submission_count(),4)

    def test_multi_function_isolation_and_strict_parameter_specs(self):
        from studio_worker.tools.resource_tools import ACTIVE, function_tool_id
        from studio_worker.workspace.roadmap_cluster import installation_available
        from studio_worker.workspace.roadmap_execution import RoadmapExecutions
        script_a = self.root / 'fn_a.py'
        script_b = self.root / 'fn_b.py'
        script_a.write_text(
            'import json, sys\nfrom pathlib import Path\n'
            'Path(sys.argv[3]).write_text(json.dumps({"fn":"a","steps":int(sys.argv[1]),"temp":float(sys.argv[2])}))\n'
        )
        script_b.write_text(
            'import json, sys\nfrom pathlib import Path\n'
            'Path(sys.argv[1]).write_text(json.dumps({"fn":"b"}))\n'
        )
        specs = {
            'steps': {'type': 'integer', 'required': True},
            'temperature': {'type': 'number', 'required': False, 'default': 300},
        }
        id_a = function_tool_id('suite', 'calc.a')
        id_b = function_tool_id('suite', 'calc.b')
        self.assertEqual(id_a, 'suite--calc-a')
        self.assertEqual(id_b, 'suite--calc-b')
        def_a = {
            'id': id_a, 'name': 'Suite A', 'version': '1',
            'source': {'kind': 'installed', 'executable': str(script_a), 'sha256': file_receipt(script_a)['sha256']},
            'interpreter': 'python',
            'argv': ['{param:steps}', '{param:temperature}', '{output:report}'],
            'parameter_specs': specs,
            'inputs': {}, 'outputs': {'report': {'filename': 'report.json', 'format': 'json'}},
            'test': {'inputs': {}, 'parameters': {'steps': 10, 'temperature': 500}, 'max_seconds': 10,
                     'outputs': {'report': {'json_keys': ['fn', 'steps', 'temp']}}},
        }
        ob_a = {
            'package_id': 'suite', 'package_version': sha(b'suite-v1'), 'manifest_sha256': sha(b'suite-manifest'),
            'source_commit': 'a' * 40, 'function_id': 'calc.a', 'reference_test_case_id': 'case-a',
            'entrypoint': def_a['source']['sha256'], 'support': {}, 'parameter_specs': specs,
        }
        def_b = {
            'id': id_b, 'name': 'Suite B', 'version': '1',
            'source': {'kind': 'installed', 'executable': str(script_b), 'sha256': file_receipt(script_b)['sha256']},
            'interpreter': 'python', 'argv': ['{output:report}'],
            'inputs': {}, 'outputs': {'report': {'filename': 'report.json', 'format': 'json'}},
            'test': {'inputs': {}, 'max_seconds': 10, 'outputs': {'report': {'json_keys': ['fn']}}},
        }
        ob_b = {
            'package_id': 'suite', 'package_version': sha(b'suite-v1'), 'manifest_sha256': sha(b'suite-manifest'),
            'source_commit': 'a' * 40, 'function_id': 'calc.b', 'reference_test_case_id': 'case-b',
            'entrypoint': def_b['source']['sha256'], 'support': {},
        }
        # Cannot override declared optional default or invent required defaults in setup parameters.
        with self.assertRaisesRegex(ValueError, 'Setup default differs'):
            self.plan('custom', {**def_a, 'parameters': {'temperature': 500}}, 'bad-default-01', onboarding=ob_a)
        with self.assertRaisesRegex(ValueError, 'Required parameter cannot declare a setup default'):
            self.plan('custom', {**def_a, 'parameters': {'steps': 10}}, 'bad-required-01', onboarding=ob_a)

        setup_a = self.plan('custom', def_a, 'suite-a-setup-01', onboarding=ob_a)
        self.start(setup_a)
        active_a = self.wait_for_activation(setup_a)
        self.assertEqual(active_a['status'], 'active', active_a)

        # Cannot plan calc.b under calc.a's function-scoped ID (tool_onboarding blocks mismatch).
        with self.assertRaisesRegex(ValueError, 'package and setup IDs differ'):
            self.plan('custom', {**def_b, 'id': id_a}, 'suite-b-wrong-id', onboarding=ob_b)
        # Cannot plan two distinct functions under the same bare package ID either.
        bare_a = self.plan('custom', {**def_a, 'id': 'suite'}, 'suite-bare-a-01', onboarding=ob_a)
        self.assertEqual(bare_a['status'], 'planned')
        with self.assertRaisesRegex(ValueError, 'already assigned to another function'):
            self.plan('custom', {**def_b, 'id': 'suite'}, 'suite-bare-b-01', onboarding=ob_b)

        setup_b = self.plan('custom', def_b, 'suite-b-setup-01', onboarding=ob_b)
        self.start(setup_b)
        active_b = self.wait(setup_b, ('active', 'failed'))
        self.assertEqual(active_b['status'], 'active', active_b)

        # Availability discovery succeeds even though calc.a has a required parameter.
        project = self.service.store.get('project', 'research')
        project['policy']['engines'] += ['private.' + id_a, 'private.' + id_b]
        self.service.register_project(project)
        target = {'project_id': 'research', 'cluster_id': 'slurm1', 'resources': {'cpus': 1, 'gpus': 0, 'memory_mb': 32}}
        self.assertTrue(installation_available(self.service, target, 'private.' + id_a, None))

        # Formal invocation enforces required params, declared default (300, NOT test 500), and strict integer type.
        with self.assertRaisesRegex(ValueError, 'Missing required parameter: steps'):
            resolve_invocation(self.service, 'private.' + id_a, {}, project_id='research', environment_id='cluster:slurm1')
        with self.assertRaisesRegex(ValueError, 'Unknown or incompatible parameter: steps'):
            resolve_invocation(self.service, 'private.' + id_a, {'steps': 1.5}, project_id='research', environment_id='cluster:slurm1')
        with self.assertRaisesRegex(ValueError, 'Unknown or incompatible parameter: steps'):
            resolve_invocation(self.service, 'private.' + id_a, {'steps': True}, project_id='research', environment_id='cluster:slurm1')
        inv_a = resolve_invocation(self.service, 'private.' + id_a, {'steps': 4}, project_id='research', environment_id='cluster:slurm1')
        self.assertEqual(inv_a['argv'][-3:], ['4', '300', 'report.json'])
        inv_b = resolve_invocation(self.service, 'private.' + id_b, {}, project_id='research', environment_id='cluster:slurm1')
        self.assertEqual(inv_b['activationId'], active_b['activation_id'])

        # Legacy flat integer defaults also reject floats like 1.5.
        from studio_worker.tools.resource_tool_manifest import args_for
        legacy_manifest = {
            'inputs': {}, 'outputs': {'out': {'filename': 'out.txt', 'format': 'text'}},
            'parameters': {'steps': 10}, 'argv': ['{param:steps}', '{output:out}'],
        }
        with self.assertRaisesRegex(ValueError, 'Unknown or incompatible parameter: steps'):
            args_for(legacy_manifest, {'steps': 1.5})

        # Legacy DB with two functions sharing one engine ID fails closed instead of running the newest function.
        colliding = deepcopy(self.service.store.get(ACTIVE, active_b['activation_id']))
        colliding['id'] = sha(b'legacy-collision')
        colliding['engine'] = 'private.' + id_a
        colliding['activated_at'] = time.time() + 10
        self.service.store.put(ACTIVE, colliding)
        with self.assertRaisesRegex(ValueError, 'Multiple functions share engine'):
            resolve_invocation(self.service, 'private.' + id_a, {'steps': 4}, project_id='research', environment_id='cluster:slurm1')
        # An explicit frozen activation_id still resolves cleanly.
        frozen = resolve_invocation(self.service, 'private.' + id_a, {'steps': 4}, project_id='research',
                                    environment_id='cluster:slurm1', activation_id=active_a['activation_id'])
        self.assertEqual(frozen['activationId'], active_a['activation_id'])

    def test_roadmap_binds_exact_private_function_and_rechecks_the_frozen_target(self):
        # Exercise stored activation resolution and graph review independently of the scheduler kernel.
        from studio_worker.tools.resource_tools import ACTIVE, _closure, environment_hash
        from studio_worker.workspace.group_contract import group_version
        from studio_worker.workspace.roadmap_execution import RoadmapExecutions
        from studio_worker.workspace.roadmap_invocation import verify_resource_invocation
        program = self.root / 'active.py'
        program.write_text('print(1)\n')
        manifest = {'argv':['{param:frames}', '{output:report}'], 'interpreter':'python', 'inputs':{},
                    'parameters':{'frames':1}, 'outputs':{'report':{'filename':'report.json','format':'json'}}}
        onboarding = {'package_id':'fixture', 'function_id':'report', 'package_version':sha(b'fixture-package'),
                      'manifest_sha256':sha(b'fixture-manifest'), 'source_commit':'c'*40, 'entrypoint':file_receipt(program)['sha256']}
        profile = self.service.store.get('cluster','slurm1')
        prefix, version = _closure(str(program), file_receipt(program), {}, 'python', profile, [])
        activation_id = sha(b'reviewed fixture')
        record = {**self.source, 'id':activation_id, 'engine':'private.fixture--report',
                  'target':{'project_id':'research','cluster_id':'slurm1','environment_id':'cluster:slurm1','queue':'short','scheduler':'slurm'},
                  'environment_sha256':environment_hash(profile), 'version':{**version,'version':'1','activation_id':activation_id,'onboarding':onboarding},
                  'manifest':manifest, 'catalogue_sha256':sha(b'fixture catalogue'), 'activated_at':1, 'command_prefix':prefix}
        self.service.store.put(ACTIVE,record)
        other_id = sha(b'different version fixture')
        self.service.store.put(ACTIVE,{**record,'id':other_id,'activated_at':2,'version':{**record['version'],
            'activation_id':other_id,'onboarding':{**onboarding,'package_version':sha(b'other package version')}}})
        project = self.service.store.get('project','research')
        project['policy']['engines'].append(record['engine'])
        self.service.register_project(project)
        other_project = 'other-research'
        self.service.register_project({'id':other_project,'name':'Other fixture project','policy':deepcopy(project['policy'])})
        foreign_id = sha(b'other project fixture')
        self.service.store.put(ACTIVE,{**record,'id':foreign_id,'activated_at':3,
            'target':{**record['target'],'project_id':other_project},
            'version':{**record['version'],'activation_id':foreign_id}})
        other_queue_id = sha(b'other legacy queue fixture')
        self.service.store.put(ACTIVE,{**record,'id':other_queue_id,'activated_at':4,
            'target':{**record['target'],'queue':'other'},
            'version':{**record['version'],'activation_id':other_queue_id}})
        stale_workspace_id = sha(b'activation with old workspace')
        self.service.store.put(ACTIVE,{**record,'id':stale_workspace_id,'activated_at':5,
            'workspace_id':sha(b'no longer registered fixture workspace'),
            'version':{**record['version'],'activation_id':stale_workspace_id}})
        step = {'id':'report','tool':record['engine'],'label':'Report','inputs':[],'outputs':[{'port':'report','resource':'report'}]}
        roadmap = {'schema_version':1,'resources':[{'id':'report','label':'Report'}],'inputs':[],'steps':[step],'outputs':['report']}
        plan = {'task_id':'fixture','name':'Fixture','original_request':'Review the report','revision':1,'roadmap':roadmap,'parameters':{},
                'target':{'cluster_id':'slurm1','project_id':'research','gpu':0,'max_seconds':10,'resources':{'cpus':1,'memory_mb':32,'gpus':0},
                          'conversation':{'provider':'codex','thread_id':'fixture'}}}
        api = RoadmapExecutions(self.service)
        standalone = api.preview(plan)['snapshot']['steps'][0]
        self.assertEqual(standalone['entry']['activation_id'],other_id)
        self.assertEqual(standalone['entry']['resource_id'],self.source['resource_id'])
        self.assertEqual(standalone['entry']['workspace_id'],self.source['workspace_id'])
        foreign_plan = {**plan,'target':{**plan['target'],'project_id':other_project}}
        self.assertEqual(api.preview(foreign_plan)['snapshot']['steps'][0]['entry']['activation_id'],foreign_id)
        other_queue_plan = {**plan,'target':{**plan['target'],'resources':{**plan['target']['resources'],'queue':'other'}}}
        self.assertEqual(api.preview(other_queue_plan)['snapshot']['steps'][0]['entry']['activation_id'],other_queue_id)
        self.assertIsNone(resolve_invocation(self.service,record['engine'],{},project_id='research',queue='short',activation_id=other_queue_id))
        self.assertIsNone(resolve_invocation(self.service,record['engine'],{},project_id='research',queue_target_id='opt-in-short'))
        with self.assertRaisesRegex(ValueError,'Unknown resource-workspace'):
            resolve_invocation(self.service,record['engine'],{},project_id='research',queue='short',activation_id=stale_workspace_id)
        self.assertIsNone(resolve_invocation(self.service,record['engine'],{},project_id='research',activation_id=foreign_id))
        verify_resource_invocation(self.service,{**standalone,'entry':None},standalone['environment'])
        definition = {'schema_version':1,'id':'report','name':'Fixture','inputs':[],
                      'steps':[{'id':'report','tool_id':'fixture','function_id':'report','package_version':onboarding['package_version'],
                                'inputs':{},'parameters':{'frames':2}}],
                      'outputs':[{'id':'report','step_id':'report','port_id':'report'}]}
        definition_text = json.dumps(definition)
        roadmap['tool_group'] = {'id':'report','version':group_version(definition_text)}
        feature = {key:onboarding[key] for key in ('package_version','source_commit','manifest_sha256','function_id')}
        feature.update(engine='installation.check',entrypoint_sha256=onboarding['entrypoint'],
                       command=['{python}','{entrypoint}','{frames}','{report}'],inputs={},outputs={'report':{'type':'file','format':'json'}},
                       parameters={'frames':2},parameter_ids=['frames'])
        plan['tool_group'] = {'definition_text':definition_text,'features':{'report':feature}}
        node = api.preview(plan)['snapshot']['steps'][0]
        self.assertEqual(node['entry']['activation_id'],activation_id)
        self.assertEqual(node['argv'],[*prefix,'2','report.json'])
        self.assertEqual(node['entry']['ports']['outputs'],{'report':['report.json','json']})
        verify_resource_invocation(self.service,node,node['environment'])
        with self.assertRaisesRegex(ValueError,'activation, ports or command changed'):
            verify_resource_invocation(self.service,{**node,'target':foreign_plan['target']},node['environment'])
        changed = deepcopy(plan)
        changed['tool_group']['features']['report']['command'][-1] = 'another-report.json'
        with self.assertRaisesRegex(ValueError,'equivalent registered executable adapter'):
            api.preview(changed)
        changed = deepcopy(plan)
        changed['tool_group']['features']['report']['outputs']['report']['format'] = 'csv'
        with self.assertRaisesRegex(ValueError,'file ports differ'):
            api.preview(changed)
        with self.assertRaisesRegex(ValueError,'activation, ports or command changed'):
            verify_resource_invocation(self.service,{**node,'argv':[*prefix,'1','report.json']},node['environment'])
        self.service.store.put(ACTIVE,{**record,'target':{**record['target'],'queue':'different'}})
        with self.assertRaisesRegex(ValueError,'activation, ports or command changed'):
            verify_resource_invocation(self.service,node,node['environment'])
        self.assertEqual(self.submission_count(),0)

    def test_git_blob_cross_platform_crlf_and_undeclared_helper_tampering(self):
        git = shutil.which('git')
        self.assertTrue(git)
        repo = self.root / 'git-tool-src'
        repo.mkdir()
        subprocess.run([git, 'init', '--quiet', '-b', 'main'], cwd=repo, check=True)
        subprocess.run([git, 'config', 'user.name', 'Test'], cwd=repo, check=True)
        subprocess.run([git, 'config', 'user.email', 'test@example.invalid'], cwd=repo, check=True)
        main_lf = b'import json, sys\nfrom pathlib import Path\nimport helper\nPath(sys.argv[1]).write_text(json.dumps({"value": helper.VALUE}))\n'
        helper_lf = b'VALUE = 42\n'
        (repo / 'run.py').write_bytes(main_lf)
        (repo / 'helper.py').write_bytes(helper_lf)
        subprocess.run([git, 'add', 'run.py', 'helper.py'], cwd=repo, check=True)
        subprocess.run([git, 'commit', '--quiet', '-m', 'Initial'], cwd=repo, check=True)
        commit = subprocess.check_output([git, 'rev-parse', 'HEAD'], cwd=repo, text=True).strip()
        entry_blob = subprocess.check_output([git, 'rev-parse', 'HEAD:run.py'], cwd=repo, text=True).strip()
        bundle = self.root / 'tool.bundle'
        subprocess.run([git, 'bundle', 'create', str(bundle), 'HEAD'], cwd=repo, check=True)
        # Simulate Windows CRLF working-tree SHA-256 while supplying the cross-platform Git blob OID.
        crlf_digest = sha(main_lf.replace(b'\n', b'\r\n'))
        self.assertNotEqual(crlf_digest, sha(main_lf))
        definition = {
            'id': 'helper-tool', 'name': 'Helper Tool', 'version': '1',
            'source': {'kind': 'git', 'url': 'https://github.com/example/helper-tool.git', 'commit': commit, 'executable': 'run.py'},
            'interpreter': 'python', 'argv': ['{output:report}'],
            'inputs': {}, 'outputs': {'report': {'filename': 'report.json', 'format': 'json'}},
            'test': {'inputs': {}, 'max_seconds': 10, 'outputs': {'report': {'contains': '42', 'json_keys': ['value']}}},
        }
        onboarding = {
            'package_id': 'helper-tool', 'package_version': sha(b'helper-pkg'), 'manifest_sha256': sha(b'helper-manifest'),
            'source_commit': commit, 'function_id': 'run', 'reference_test_case_id': 'smoke',
            'entrypoint': crlf_digest, 'entrypoint_git_object': entry_blob, 'support': {}, 'support_git_objects': {},
        }
        setup = self.plan('fresh', definition, 'git-helper-setup-01', onboarding=onboarding)
        staging = self.workspace / 'software' / '.aimatterlab' / 'setups' / setup['id']
        staging.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(bundle, staging / 'package.release')
        self.start(setup)
        active = self.wait_for_activation(setup)
        self.assertEqual(active['status'], 'active', active)

        # Clean invocation resolves while helper.py is untouched.
        resolved = resolve_invocation(self.service, 'private.helper-tool', {}, project_id='research', environment_id='cluster:slurm1')
        self.assertIsNotNone(resolved)
        self.assertTrue(resolved['version'].get('install_tree_sha256'))

        # Modifying the undeclared sibling helper.py must invalidate activation immediately.
        install_root = Path(active['install_root'])
        (install_root / 'helper.py').write_bytes(b'VALUE = 999\n')
        with self.assertRaisesRegex(ValueError, 'supporting file changed'):
            resolve_invocation(self.service, 'private.helper-tool', {}, project_id='research', environment_id='cluster:slurm1')


class ExecutionSkillProvenanceTest(unittest.TestCase):
    def _fixture(self, source):
        return {
            'id': 'hotham',
            'name': 'HotHam',
            'version': '0.1.0',
            'source': source,
            'argv': ['--config', '{input:cfg}'],
            'inputs': {'cfg': {'filename': 'cfg.yaml', 'format': 'yaml'}},
            'outputs': {'log': {'filename': 'out.log', 'format': 'text'}},
        }

    def test_execution_skill_records_source_provenance_without_onboarding(self):
        target = {'environment_id': 'cluster:slurm1', 'cluster_id': 'slurm1'}
        version = {'tool_executable': '/opt/hotham/bin/hotham'}
        test_receipt = {'job_id': 'job-1'}
        git_skill = execution_skill(
            self._fixture({'kind': 'git', 'url': 'https://github.com/example/hotham.git', 'commit': 'b' * 40}),
            target, version, test_receipt, 'act123456789000',
        )
        self.assertIn('Source provenance: git `https://github.com/example/hotham.git` at commit `' + 'b' * 40 + '`.', git_skill['body'])
        self.assertNotIn('Registered delivery', git_skill['body'])
        self.assertEqual(git_skill['sha256'], sha(git_skill['body'].encode()))
        self.assertLessEqual(len(git_skill['body'].encode()), 16384)

        archive_digest = 'c' * 64
        archive_skill = execution_skill(
            self._fixture({'kind': 'archive', 'url': 'https://example.com/tool.tar.gz', 'sha256': archive_digest}),
            target, version, test_receipt, 'act123456789000',
        )
        self.assertIn('Source provenance: `archive` `https://example.com/tool.tar.gz` with SHA-256 `' + archive_digest + '`.', archive_skill['body'])

        installed_digest = 'd' * 64
        installed_skill = execution_skill(
            self._fixture({'kind': 'installed', 'executable': '/usr/local/bin/tool', 'sha256': installed_digest}),
            target, version, test_receipt, 'act123456789000',
        )
        self.assertIn('Source provenance: installed executable `/usr/local/bin/tool` (SHA-256 `' + installed_digest + '`).', installed_skill['body'])

    def test_execution_skill_preserves_registered_delivery_with_onboarding(self):
        target = {'environment_id': 'cluster:slurm1', 'cluster_id': 'slurm1'}
        version = {
            'tool_executable': '/opt/hotham/bin/hotham',
            'onboarding': {
                'package_id': 'hotham',
                'package_version': '1.0.0',
                'source_commit': 'a' * 40,
                'manifest_sha256': 'e' * 64,
                'function_id': 'hamiltonian.infer',
                'reference_test_case_id': 'smoke',
            },
        }
        skill = execution_skill(
            self._fixture({'kind': 'git', 'url': 'https://github.com/example/hotham.git', 'commit': 'a' * 40}),
            target, version, {'job_id': 'job-2'}, 'act123456789000',
        )
        self.assertIn('Registered delivery `hotham@1.0.0`, source commit `' + 'a' * 40 + '`', skill['body'])
        self.assertNotIn('Source provenance:', skill['body'])
        self.assertEqual(skill['sha256'], sha(skill['body'].encode()))

