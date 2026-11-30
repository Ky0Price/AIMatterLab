"""Internal search/queue adapter; ordinary project config must not acquire child submission rights."""
import json
from pathlib import Path
import tempfile
import unittest

from studio_worker.tools import magus_search_chunks as chunks


class SearchChunkContract(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name).resolve(); self.rel='generateFold/init1/0000';self.parent='d'*24
        self.folder=self.root/self.rel;self.folder.mkdir(parents=True)
        self.cfg=self.root/'config.yaml';self.cfg.write_bytes(b'{}');self.pool=self.root/'formula_pool';self.pool.write_bytes(b'4\n')
        self.setup={'work_dir':str(self.root),'input_file':str(self.cfg),'formula_pool_file':str(self.pool),'number':2,'num_workers':1,'format_filter':None,'local_chunk_size':None,'log_level':'INFO','generator_state':{'volume_ratio':3},**{k:str(self.folder/v) for k,v in chunks.TARGETS.items()}}
        self.manager=chunks.SearchGenerationManager(self.root,{'id':self.parent,'snapshots':[{'name':'config.yaml','sha256':chunks.sha(b'{}')}]},'short',2,0)

    def request(self,**changes):
        (self.folder/'setup.yaml').write_text(json.dumps({**self.setup,**changes}))
        return chunks.request(self.root,self.rel,self.parent,config_sha256=chunks.sha(b'{}'))

    def test_paths_identity_resources_and_native_state(self):
        self.assertEqual(self.request()['pool_sha256'],chunks.sha(b'4\n'))
        for changes in ({'output_file':str(self.root/'raw.traj')},{'input_file':'../config.yaml'},{'num_workers':True},{'num_workers':3},{'number':129},{'number':0},{'preProcessing':'irrelevant'},{'generator_parameters':{}},{'generator_state':{'volume_ratio':float('inf')}},{'format_filter':[2]}):
            with self.subTest(changes=changes),self.assertRaises(ValueError):self.request(**changes)
        for relative in ('generateFold/../../0000','generateFold/init1/0','generateFold/fill2/../0000'):
            with self.assertRaises(ValueError):chunks.request(self.root,relative,self.parent,config_sha256=chunks.sha(b'{}'))
        self.cfg.write_bytes(b'changed');
        with self.assertRaisesRegex(ValueError,'frozen input'):self.request()

    def test_completed_reply_requires_corresponding_output_bytes(self):
        spec=self.request();self.manager.jobs.append(spec);chunks.publish(self.folder/chunks.REQUEST,spec)
        with self.assertRaises(TimeoutError):self.manager.wait_jobs_done(1)
        self.assertFalse((self.folder/chunks.REPLY).exists());(self.folder/'DONE').touch();(self.folder/'raw.traj').write_bytes(b'fixture')
        summary={'requested':2,'generated':2,'written':2,'status':'success','errors':[]};(self.folder/'summary.json').write_text(json.dumps(summary))
        reply={'parent':self.parent,'chunk':self.rel,'child':'1'*24,'job_id':'100','request_sha256':chunks.sha((self.folder/chunks.REQUEST).read_bytes()),'status':'succeeded','sha256':{n:chunks.sha((self.folder/n).read_bytes()) for n in ('raw.traj','summary.json','DONE')}}
        chunks.publish(self.folder/chunks.REPLY,reply);chunks.publish(self.folder/chunks.REPLY,reply)
        with self.assertRaises(ValueError):chunks.publish(self.folder/chunks.REPLY,{**reply,'child':'2'*24})
        (self.folder/'raw.traj').write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError,'changed'):self.manager.wait_jobs_done(1)
        (self.folder/'raw.traj').write_bytes(b'fixture');self.manager.wait_jobs_done(1);self.assertEqual(self.manager.completed[0]['written'],2)

    @unittest.skipUnless(__import__('os').name=='posix','Linux scheduler service')
    def test_service_handoff_requires_bound_completed_child_and_is_write_once(self):
        from studio_worker.tools.magus_child_handoff import deliver
        # Model only the Worker-owned records; generate real byte identities, not scheduler execution.
        parent_dir=self.root/'parent';dest=parent_dir/'simulation'/self.rel;dest.mkdir(parents=True)
        child_dir=self.root/'child';source=child_dir/'simulation';source.mkdir(parents=True)
        spec=self.request();chunks.publish(dest/chunks.REQUEST,spec);digest=chunks.sha((dest/chunks.REQUEST).read_bytes())
        parent={'id':self.parent,'job_id':'1','engine':'local-test','cluster_id':'test','project_id':'project','remote_directory':str(parent_dir),'status':'running'}
        child={**parent,'id':'e'*24,'job_id':'2','remote_directory':str(child_dir),'nonce':'example','exit':{'nonce':'example','exit_code':0},'execution_check':{'status':'passed'},'status':'succeeded','snapshots':[{'name':chunks.REQUEST,'sha256':digest}],'bound_invocation':{'owner':{'kind':'magus-generation-child','parent':self.parent,'parent_job':'1','chunk':self.rel}}}
        (source/'raw.traj').write_bytes(b'original');(source/'summary.json').write_text(json.dumps({'status':'success','errors':[],'requested':2,'written':2,'generated':2}));(source/'DONE').touch()
        for run in ({**child,'status':'unknown'},{**child,'project_id':'other'},{**child,'exit':{'nonce':'other','exit_code':0}},{**child,'job_id':'1'}):
            with self.assertRaises(ValueError):deliver(parent,run)
        with self.assertRaises(ValueError):deliver({**parent,'cancel_requested':True},child)
        (dest/'raw.traj').write_bytes(b'conflict')
        with self.assertRaises(ValueError):deliver(parent,child)
        self.assertFalse((dest/chunks.REPLY).exists());(dest/'raw.traj').unlink()
        outside=self.root/'outside';outside.write_bytes(b'untouched');(dest/'raw.traj').symlink_to(outside)
        with self.assertRaises(OSError):deliver(parent,child)
        self.assertEqual(outside.read_bytes(),b'untouched');(dest/'raw.traj').unlink()
        record=deliver(parent,child);self.assertEqual(deliver(parent,child),record);self.assertEqual(json.loads((dest/chunks.REPLY).read_bytes()),record)

    def test_budget_needs_reviewed_driver_and_scoped_owner(self):
        from studio_worker.tools.magus_child_service import ENTRY,DRIVER,parent_plan,plan
        for f,b in [(True,4),(0,4),(1,129),(3,2),(9,9)]:
            with self.assertRaises(ValueError):plan({'fanout':f,'max_children':b})
        record={'command':['/bin/python',ENTRY,'search-queue','2','4'],'bound_invocation':{'owner':{'kind':'magus-job'},'files':{DRIVER:'reviewed'},'version':{'tool_executable':ENTRY}}}
        self.assertEqual(parent_plan(record),{'fanout':2,'max_children':4});record['bound_invocation']['owner']['kind']='workflow';self.assertIsNone(parent_plan(record));record['bound_invocation']['owner']['kind']='configuration';record['bound_invocation']['files']={}
        with self.assertRaises(ValueError):parent_plan(record)

    def test_only_gpu_training_recipe_may_dispatch_mlpool(self):
        from studio_worker.tools.magus_child_service import load_request,child_version,DRIVER,ENTRY
        from studio_worker.tools.magus_queue_recipes import POOL_TRAIN,recipes
        recipe=next(r for r in recipes(self.root) if r['id']==POOL_TRAIN);self.assertEqual(recipe['test']['resources']['gpus'],1);self.assertEqual(set(recipe['dependencies']),{'bwrap','nep'})
        root=self.root/'simulation/generation-requests';root.mkdir(parents=True);(root/'0001.json').write_text(json.dumps('generateFold/mlpool1/0000'))
        version={'tool_executable':ENTRY,'files':{DRIVER:'original'},'magus_trainer':{'path':'/registered/nep'}};parent={'remote_directory':str(self.root),'command':['python',ENTRY,'search-queue-ml-nep','2','4'],'bound_invocation':{'owner':{'kind':'configuration'},'files':version['files'],'version':version}}
        with self.assertRaisesRegex(ValueError,'location'):load_request(parent,1)
        parent['command'][2]='search-queue-train-nep'
        with self.assertRaises(FileNotFoundError):load_request(parent,1)  # valid location, no fabricated worker request
        child=child_version(parent);self.assertNotIn('magus_trainer',child);self.assertIn('magus_trainer',version);self.assertEqual(child['tool_executable_sha256'],'original')

    def test_native_absolute_volume_bounds(self):
        from studio_worker.tools.magus_cpu_input import check
        for a,b in [(4,3),(True,30),(24,float('inf'))]:
            self.cfg.write_text(json.dumps({'minVolume':a,'maxVolume':b}));
            with self.assertRaisesRegex(ValueError,'volume'):check('generate',{},self.root)
        self.cfg.write_text('minVolume: 24\nmaxVolume: 32\n');self.assertEqual(check('generate',{},self.root)['status'],'passed')

    def test_generic_search_does_not_enable_fanout(self):
        from studio_worker.tools.magus_cpu_input import check
        self.cfg.write_text('generator: {mode: parallel, queueName: other}\n')
        for options in ({},{'search_queue':{'mode':'parallel','queueName':'short','numCore':1,'numParallel':2}}):
            with self.assertRaises(ValueError):check('search',{},self.root,**options)
