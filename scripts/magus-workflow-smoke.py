"""Run a confirmed MAGUS roadmap against the source and inputs of the isolated CPU acceptance."""
import argparse
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend' / 'worker'))
from studio_worker.compute.service import Service
from studio_worker.infrastructure.util import atomic_json
from studio_worker.workspace.roadmap_execution import RoadmapExecutions


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('accepted', type=Path, help='Directory of a passing magus-cpu-smoke suite')
    parser.add_argument('output', type=Path, help='New isolated output directory')
    parser.add_argument('--training',action='store_true',help='Run the reviewed GPU training graph and publish the newly trained model')
    opt = parser.parse_args()
    accepted = opt.accepted.resolve()
    assert json.loads((accepted/'report.json').read_bytes())['status'] == 'passed'
    registration = json.loads((accepted/'registration.json').read_bytes())
    opt.output.mkdir(parents=True, exist_ok=False)
    service = Service(opt.output/'worker', schedule=False)
    try:
        from studio_worker.transport.routes import dispatch
        from studio_worker.tools.magus_adapter import ENGINES
        # Do not touch/reopen a live service: read only the earlier smoke fixture's immutable run export.
        first = json.loads((accepted/'report.json').read_bytes())['cases'][0]
        env = json.loads((Path(first['directory'])/'reproduction.json').read_bytes())['environment_snapshot']
        extensions={'trainer':env['magus_trainer']} if opt.training else {}
        observed = dispatch(service,'POST','/api/tool-magus/environment',{'name':env['name'],'source_root':env['repositories']['magus'],
            'python':env['executables']['python'],'magus_source':env['magus_source'],**extensions},admin=True)
        assert observed['environment_id'] == registration['environment_id']
        files = {key:str(accepted/'inputs'/value) for key,value in {'gen':'generation.yaml','calc':'calculate.yaml','emt':'inputFold/EMT/emt.yaml'}.items()}
        service.register_project({'id':'chain','name':'MAGUS workflow acceptance','policy':{'engines':list(ENGINES),'input_roots':[str(accepted/'inputs')],
            'environments':[env['id']], 'gpus':[0] if opt.training else [], 'max_seconds':90}})
        def ports(**mapping): return [{'port':port,'resource':rid} for port,rid in mapping.items()]
        graph = {'schema_version':1,'inputs':list(files),'outputs':['calculated'], 'resources':[
            *[{'id':k,'label':k,'field':'files.'+k,'basis':'user'} for k in files],{'id':'structures','label':'Generated structures','format':'ase-traj'},
            {'id':'calculated','label':'Calculated structures','basis':'user','format':'ase-traj','requirements':['three frames'],
             'checks':[{'requirement':'three frames','fact':'frames','op':'eq','value':3}]}], 'steps':[
            {'id':'generate','tool':'magus.generate','label':'Generate Al','parameter_field':'generate','inputs':ports(config='gen'),'outputs':ports(structures='structures')},
            {'id':'calculate','tool':'magus.calculate','label':'Evaluate generated Al','parameter_field':'calculate',
             'inputs':ports(config='calc',structures='structures',**{'template-EMT-emt':'emt'}),'outputs':ports(calculated='calculated')}]}
        plan = {'task_id':'chain','revision':1,'name':'Generate and label','original_request':'Generate three Al structures and evaluate with EMT',
                'parameters':{'files':files,'generate':{'number':3},'calculate':{'mode':'scf'}},'roadmap':graph,
                'target':{'project_id':'chain','environment_id':env['id'],'gpu':0,'max_seconds':90}}
        if opt.training:
            files={key:str(accepted/'inputs'/name) for key,name in [('cfg','search-train.yaml'),('reference','carbon.nep'),('dataset','train.xyz')]}
            resources=[{'id':k,'label':k,'field':'files.'+k,'basis':'user'} for k in files]
            graph={'schema_version':1,'inputs':list(files),'outputs':['trained'],'resources':[*resources,{'id':'trained','label':'Trained carbon potential','basis':'user','format':'nep-model'}],
                   'steps':[{'id':'search','tool':'magus.search','label':'Train in native ML search','parameter_field':'search',
                             'inputs':ports(config='cfg',**{'model-NEP-nep':'reference','train-ML-xyz':'dataset'}),'outputs':ports(model='trained')}]}
            plan.update(roadmap=graph,name='Native training graph',original_request='Train a new NEP in the authorized MAGUS search',parameters={'files':files,'search':{'use_ml':True,'train_nep':True}})
        api = RoadmapExecutions(service)
        review = api.preview(plan)
        state = api.confirm({'plan':plan,'snapshot_sha256':review['snapshot_sha256']})
        deadline = time.monotonic()+210
        while state['status']=='running' and time.monotonic()<deadline:
            api.advance(state['id']); service.tick()
            state = api.status({'task_id':'chain','execution_id':state['id']})
            time.sleep(.15)
        atomic_json(opt.output/'chain.json', state)
        assert state['status']=='passed', state['nodes']
        if opt.training:
            run=service.store.run(state['nodes']['search']['run_id']);training=run['output_validation']['training']
            assert state['artifacts']['trained']['sha256']==training['model_sha256'] and training['rounds']==2
            print(json.dumps({'status':'passed','published':state['artifacts']['trained']['sha256'],'training':training}));return
        receipt, = state['nodes']['calculate']['consumed']
        assert receipt['sha256']==state['artifacts']['structures']['sha256'] and receipt['producer']['run_id']==state['nodes']['generate']['run_id']
        print(json.dumps({'status':state['status'],'frames':receipt['frames'],'input_sha256':receipt['sha256'],'bytes':receipt['bytes_read']}))
    finally:
        service.close(); service.store.db.close()


if __name__ == '__main__':
    main()
