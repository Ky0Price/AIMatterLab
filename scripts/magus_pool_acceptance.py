"""Independent geometry/composition verification for standalone native generate."""
import hashlib
import json
from pathlib import Path


def stage(work):
    import yaml
    cfg={'symbols':['Na','Cl'],'formulaType':'var','formula':[[1,0],[0,1]],'min_n_atoms':4,'max_n_atoms':8,'spacegroup':[1],'volRatio':3,'dRatio':0.6}
    (work/'chosen.yaml').write_text(yaml.safe_dump(cfg));(work/'chosen.pool').write_text('# counts of Na, Cl formula units\n2 3\n');return {'config':str(work/'chosen.yaml'),'formula-pool':str(work/'chosen.pool')}


def compare(path,expected=12):
    from ase.io import read
    import numpy as np
    frames=read(path,':');assert len(frames)==expected;seen=set();volumes=[]
    for atoms in frames:
        symbols=atoms.get_chemical_symbols();assert symbols.count('Na')==2 and symbols.count('Cl')==3 and len(symbols)==5
        assert np.isfinite(atoms.positions).all() and np.isfinite(atoms.cell).all() and atoms.pbc.all() and atoms.get_volume()>0
        assert atoms.calc is None or 'energy' not in atoms.calc.results
        seen.add(hashlib.sha256(atoms.cell.array.tobytes()+atoms.positions.tobytes()).hexdigest());volumes.append(atoms.get_volume())
    assert len(seen)==expected
    return {'frames':len(frames),'composition':'Na2Cl3','distinct_coordinate_and_cell_hashes':len(seen),'min_volume_A3':min(volumes),'max_volume_A3':max(volumes)}


def verify_queue(fixture,out,setups,family):
    from studio_worker.infrastructure.util import atomic_json
    work=fixture.workspace/'workfile';inputs=stage(work);key='magus-generate-workers-pool';setup=setups[key];svc=fixture.service;engine='private.'+key
    proj=svc.store.get('project','research');svc.register_project({'id':'pool-science','name':'Pool science','policy':{**proj['policy'],'engines':[engine]}})
    choice,=fixture.call('list',fixture.source)['magus_jobs']
    params={'number':12,'workers':2,'chunk_size':2};give={'cpus':2,'memory_mb':512,'gpus':0};data={**fixture.source,**{k:choice[k] for k in ('activation_id','project_id','cluster_id','environment_id')},'inputs':inputs,'parameters':params,'resources':give,'name':'One allocation: sodium and chlorine','max_seconds':90,'request_id':'pool-accepted'}
    before=fixture.submission_count()
    for bad in ({'resources':{**give,'cpus':1}},{'parameters':{**params,'workers':0}},{'inputs':{'config':inputs['config']}}):
        try:fixture.call('magus-job',{**data,**bad})
        except (PermissionError,ValueError):pass
        else:raise AssertionError('Invalid generation draft accepted')
    draft=fixture.call('magus-job',data);rid=draft['id'];assert draft['status']=='draft' and fixture.submission_count()==before
    assert fixture.call('magus-job',data)['id']==rid
    act=lambda action,**extra:fixture.call('magus-job-action',{**fixture.source,'run_id':rid,'action':action,**extra})
    submit=act('submit');assert act('submit')['job_id']==submit['job_id'];folder=Path(draft['remote_directory']);r=fixture.scheduler.finish(submit['job_id'],folder);ended=act('status');assert ended['status']=='succeeded',((folder/'console.log').read_text()[-2500:],r.stderr)
    collection=act('collect');files={f['name']:f for f in collection['files']};raw=act('result',name='simulation/generation-workers.json');proof=json.loads(raw['text']);assert raw['sha256']==files[raw['name']]['sha256']
    assert proof['pool_sha256']==hashlib.sha256(Path(inputs['formula-pool']).read_bytes()).hexdigest()==files['simulation/formula-pool.txt']['sha256']
    assert proof['trajectory_sha256']==files['simulation/gen.traj']['sha256'] and proof['requested']==proof['written']==12
    assert len(proof['chunks'])==6 and len(proof['observed_worker_pids'])==2 and proof['parent_pid'] not in proof['observed_worker_pids']
    assert proof['run_id']==rid and proof['worker_seeds']=={str(pid):[int(rid[i:i+8],16) for i in (0,8,16)]+[pid] for pid in proof['observed_worker_pids']}
    assert all(c['requested']==c['written']==c['generated']==2 and not c['errors'] for c in proof['chunks'])
    geometry=compare(Path(files['simulation/gen.traj']['path']));native=json.loads(act('result',name='simulation/magus-receipt.json')['text']);assert native['argv']==['generate','-i','config.yaml','-n','12','-j','2','--chunk-size','2','--formula-pool','formula-pool.txt']
    frames=[act('result',name='simulation/gen.traj',frame=i) for i in range(2)]
    assert all(f['structure']['n_atoms']==5 and 'energy_eV' not in f['structure'] for f in frames)
    assert fixture.submission_count()==before+1 and all(not s.startswith(('#SBATCH --time=','#BSUB -W ')) for s in draft['script'].splitlines())
    import shutil
    for name in ('gen.traj','magus-receipt.json','generation-workers.json','formula-pool.txt'):shutil.copyfile(files['simulation/'+name]['path'],out/name)
    record={'scope':'Real MAGUS process pool inside one simulated queue allocation; no SSH network','status':'passed','family':family,'choice':choice,'recipe':setup['manifest'],'draft':draft,'submitted':submit,'ended':ended,'collection':{k:collection[k] for k in ('run','files','manifest')},'previews':{raw['name']:raw},'observations':frames,'native':native,'proof':proof,'geometry':geometry,'science_submissions':1};atomic_json(out/'generate.json',record);print(family,geometry,proof['observed_worker_pids'],flush=True)
