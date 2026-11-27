"""Verify each MAGUS queue template with the real CPU package and an in-process scheduler fixture. No SSH."""
import argparse
import json
import shutil
import sys
from pathlib import Path

worker = Path(__file__).resolve().parents[1]/'backend/worker'
sys.path[:0] = [str(worker),str(worker/'tests')]
from test_resource_tools import ResourceToolsTest
from studio_worker.infrastructure.util import atomic_json


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output',type=Path,help='New test record directory')
    parser.add_argument('--family',choices=('slurm','lsf'),default='slurm')
    opts = parser.parse_args()
    opts.output.mkdir(parents=True,exist_ok=False)
    fixture = ResourceToolsTest()
    records=[]
    try:
        fixture.setUp()
        from test_cluster_roadmap import IsolatedSchedulerTransport
        from studio_worker.compute.ssh_service import scheduler_profile
        import magus
        from ase.build import bulk
        from ase.io import write
        svc=fixture.service
        fixture.scheduler=IsolatedSchedulerTransport(fixture.root,opts.family)
        scheduler_profile(svc,{'id':'magus-fixture','name':'MAGUS acceptance scheduler','scheduler':opts.family,'queue':'short',
            'environment':{'executables':{'python':sys.executable}},'limits':{'cpus':2,'gpus':0,'memory_mb':1024},
            'remote_root':str(fixture.root/'scheduler'),'read_roots':[str(fixture.root)]})
        project=svc.store.get('project','research');project['policy'].update(clusters=['magus-fixture'],max_seconds=100)
        svc.register_project(project)
        workfile=fixture.workspace/'workfile'
        write(workfile/'Al.traj', bulk('Al','fcc',a=4.05,cubic=True))
        shutil.copyfile(Path(magus.__file__).resolve().parents[1]/'examples/01--5-host-guest/POSCAR',workfile/'Li.vasp')
        recipes=fixture.call('list',fixture.source)['magus_recipes']
        for recipe in recipes:
            row=fixture.call('plan',{**fixture.source,'route':'custom','manifest':recipe,'request_id':'test-'+recipe['id'],
                'project_id':'research','cluster_id':'magus-fixture','environment_id':'cluster:magus-fixture'})
            fixture.start(row); terminal=wait_for_test_allocation(fixture,row)
            entry={'id':recipe['id'],'status':terminal['status'],'test':terminal.get('test')};records.append(entry)
            run=svc.clusters.raw(terminal['test']['run_id']); folder=Path(run['remote_directory'])
            receipt=folder/'simulation/magus-receipt.json'
            if receipt.is_file(): entry['native']=json.loads(receipt.read_bytes())
            if entry['status']!='active':
                entry['message']=terminal.get('message')
                for filename in ('validation.stderr','console.log'):
                    if (folder/filename).is_file():entry[filename]=(folder/filename).read_text(errors='replace')[-2500:]
            atomic_json(opts.output/'queue.json',records);print(recipe['id'],entry['status'],flush=True)
        assert fixture.submission_count()==len(records)==7
        assert all(r['status']=='active' and r['native']['status']=='passed' for r in records), [x for x in records if x['status']!='active']
        run_chain(fixture, opts.output, recipes)
    finally:
        fixture.doCleanups()


def wait_for_test_allocation(fixture, row):
    """Run the spooled test script once, after the scheduler has assigned its job ID."""
    import time
    seen = set()
    deadline = time.monotonic() + 120
    while time.monotonic() < deadline:
        setup = fixture.call('status', fixture.ref(row))
        if setup['status'] in ('active', 'failed'):
            return setup
        phase = setup.get('test', {})
        if phase.get('status') in ('queued', 'running', 'unknown'):
            run = fixture.service.clusters.raw(phase['run_id'])
            job_id = run.get('job_id')
            if job_id and job_id not in seen:
                seen.add(job_id)
                fixture.scheduler.finish(job_id, Path(run['remote_directory']))
            fixture.service.clusters.poll(run['id'])
        time.sleep(.05)
    raise TimeoutError(f"No terminal queue test receipt for {row['id']}")


def run_chain(fixture, output, recipes):
    from studio_worker.workspace import resource_workspace
    from studio_worker.workspace.roadmap_execution import RoadmapExecutions
    svc=fixture.service; work=fixture.workspace/'workfile'
    owner={'provider':'codex','thread_id':'magus-fixture'}
    paths={}; steps=[]
    for fn in ('generate','calculate'):
        recipe=next(r for r in recipes if r['id']=='magus-'+fn)
        inputs=[]
        for key, initial in recipe['test']['inputs'].items():
            if key=='structures': rid='structures'
            else:
                rid=fn+'-'+key; source=work/(rid+'.yaml');source.write_text(initial['text']);paths[rid]=str(source)
            inputs.append({'port':key,'resource':rid})
        port='structures' if fn=='generate' else 'calculated'
        steps.append({'id':fn,'label':fn,'tool':'private.magus-'+fn,'inputs':inputs,'outputs':[{'port':port,'resource':port}]})
    graph={'schema_version':1,'inputs':list(paths),'outputs':['calculated'],'steps':steps,'resources':[
        *[{'id':key,'label':key,'field':'files.'+key,'basis':'user'} for key in paths],{'id':'structures','label':'Generated Al'},
        {'id':'calculated','label':'EMT energies and forces','basis':'user','requirements':['three frames'],
         'checks':[{'requirement':'three frames','fact':'frames','op':'eq','value':3}]}]}
    project=svc.store.get('project','research');project['policy']['engines']+=['private.magus-generate','private.magus-calculate'];svc.register_project(project)
    api=RoadmapExecutions(svc); plan={'task_id':'chain','revision':1,'name':'MAGUS chain','original_request':'Generate three Al structures and evaluate with EMT',
        'parameters':{'files':paths},'roadmap':graph,'target':{'project_id':'research','cluster_id':'magus-fixture','resources':{'cpus':1,'gpus':0,'memory_mb':512},'gpu':0,'max_seconds':90,'conversation':owner}}
    preview=api.preview(plan)
    workspace=resource_workspace.session(svc,{**fixture.source,'date':'2026-11-24',**owner},allocate=True)
    state=api.confirm({'plan':plan,'snapshot_sha256':preview['snapshot_sha256'],'workspace_receipt':workspace})
    query={'task_id':'chain','execution_id':state['id']};seen=set()
    for _ in range(10):
        api.advance(state['id']);state=api.status(query)
        if state['status']!='running':break
        for node in state['nodes'].values():
            job=node.get('job_id')
            if job and job not in seen:
                seen.add(job);run=svc.clusters.raw(node['run_id']);fixture.scheduler.finish(job,Path(run['remote_directory']));svc.clusters.poll(run['id'])
    atomic_json(output/'chain.json',state)
    assert state['status']=='passed' and len(seen)==2,state['nodes']
    consumed,=state['nodes']['calculate']['consumed']
    assert consumed['sha256']==state['artifacts']['structures']['sha256'] and consumed['producer']['run_id']==state['nodes']['generate']['run_id']
    print('MAGUS scheduler graph passed:',consumed['frames'],'frames,',consumed['sha256'])


if __name__=='__main__': main()
