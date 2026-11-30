"""Two independent projects and one real GPU, using only the local simulated scheduler."""
import argparse
import hashlib
import json
import shutil
import sys
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile
import yaml

worker=Path(__file__).resolve().parents[1]/'backend/worker';sys.path[:0]=[str(worker),str(worker/'tests')]
from studio_worker.infrastructure.util import atomic_json
from studio_worker.compute.ssh_service import scheduler_profile
from test_resource_tools import ResourceToolsTest
from test_cluster_roadmap import IsolatedSchedulerTransport
H=lambda data:hashlib.sha256(data).hexdigest()


def run(o):
    f=ResourceToolsTest();f.setUp();sched=IsolatedSchedulerTransport(f.root,o.family);f.scheduler=sched;sched.env['CUDA_VISIBLE_DEVICES']='0';key='magus-search-qe-relax-train-nep' if o.relax else 'magus-search-qe-train-nep'
    try:
        svc=f.service;work=f.workspace/'workfile';src=o.seed/'inputs';seed=json.loads((o.seed/'report.json').read_bytes());assert H((src/'train.xyz').read_bytes())==seed['qe_training']['seed_sha256'];cfg=yaml.safe_load((src/'config.yaml').read_bytes());cfg['MainCalculator']['calculator']='espresso' if o.family=='slurm' else 'qe';(work/'science.yaml').write_text(yaml.safe_dump(cfg));(work/('qe-relax-train.yaml' if o.relax else 'qe-train.yaml')).write_text(yaml.safe_dump({**cfg,'numGen':1,'initSize':2,'poolSize':2}));
        for n in ('train.xyz','species.UPF','pw.scf'):shutil.copyfile(src/n,work/n)
        if o.relax:shutil.copyfile(src/'pw.relax',work/'pw.relax');assert cfg.get('DFTRelax') and not cfg.get('DFTScf')
        scheduler_profile(svc,{'id':'joint','name':'Local isolated '+o.family,'scheduler':o.family,'queue':'short','environment':{'executables':{'python':sys.executable,'pw':str(o.pw.resolve(strict=True)),'nep':str(o.trainer.resolve(strict=True)),'bwrap':str(o.bwrap.resolve(strict=True))}},'limits':{'cpus':2,'gpus':1,'memory_mb':2048},'remote_root':str(f.root/'runs'),'read_roots':[str(f.root)]})
        project=svc.store.get('project','research');project['policy'].update(clusters=['joint'],max_seconds=180);svc.register_project(project);recipe=next(r for r in f.call('list',f.source)['magus_recipes'] if r['id']==key)
        plan=f.call('plan',{**f.source,'request_id':'review-qet','route':'custom','manifest':recipe,'project_id':'research','cluster_id':'joint','environment_id':'cluster:joint'});f.start(plan);done=run_path(str(Path(__file__).with_name('magus-queue-smoke.py')))['wait_for_test_allocation'](f,plan);assert done['status']=='active',done.get('message');svc.register_project({'id':'qet-science','name':'Independent QE training','policy':{**project['policy'],'engines':['private.'+key]}})
        choice,=f.call('list',f.source)['magus_jobs'];fields={k:choice[k] for k in ('activation_id','project_id','environment_id','cluster_id')};files={k:str(work/n) for k,n in [('config','science.yaml'),('upf','species.UPF'),('train-ML-xyz','train.xyz'),('pw-scf','pw.scf')]};assert choice['required_gpus']==1 and choice['magus_qe']['sha256']==seed['qe_training']['program_sha256'] and choice['magus_trainer']['sha256']==seed['qe_training']['trainer_sha256']
        if o.relax:files['pw-relax']=str(work/'pw.relax')
        spec={**f.source,**fields,'name':'Two-generation QE '+('DFTRelax' if o.relax else 'DFTScf')+' training','request_id':'fresh-qet-science','resources':{'cpus':1,'gpus':1,'memory_mb':512},'parameters':{},'inputs':files,'max_seconds':180}
        try:f.call('magus-job',{**spec,'resources':{**spec['resources'],'gpus':0}})
        except (ValueError,PermissionError):pass
        else:raise AssertionError('Missing GPU was not rejected')
        draft=f.call('magus-job',spec);act=lambda action,**kw:f.call('magus-job-action',{**f.source,'run_id':draft['id'],'action':action,**kw});submitted=act('submit');assert submitted['job_id']==act('submit')['job_id'];sched.finish(submitted['job_id'],Path(draft['remote_directory']));ended=act('status');assert ended['status']=='succeeded',ended.get('exit');col=act('collect');report_name='simulation/qe-training.json';preview=act('result',name=report_name);report=json.loads(preview['text']);files={a['name'][11:]:a for a in col['files'] if a['name'].startswith('simulation/')};g1,g2,g3=report['rounds'];assert len(g2['added'])>0 and g3['used_model_sha256']==g2['model_sha256'] and len({r['model_sha256'] for r in report['rounds']})==3 and report['model_sha256']==files['mlFold/ML/nep.txt']['sha256'];assert col['magus_training']['scheduler_gpu']=='0'
        if o.relax:
            assert [g['reference_mode'] for g in (g1,g2,g3)]==['scf','relax','relax'];assert all(any(r['added'] and r['max_displacement_A']>.01 and r['bfgs_steps']>0 for r in g['references']) for g in (g2,g3))
        with ZipFile(files['qe-training-files.zip']['path']) as z:
            entries=json.loads(z.read('files.json'));assert set(z.namelist())==entries.keys()|{'files.json'} and all(H(z.read(n))==h for n,h in entries.items());assert entries['results/gen2.traj']==files['final-generation.traj']['sha256'];assert all(entries[f"mlFold/ML/training-{r['round']:04d}/nep.txt"]==r['model_sha256'] for r in report['rounds']);assert all(any(ref['output_sha256']==h and n.startswith(f"calcFold/QE/batch-{r['round']:04d}/output.") for n,h in entries.items()) for r in report['rounds'] for ref in r['references'])
        # Persist the actual verified destination, not a second copy of the compute directory.
        export=o.output/'collected';export.mkdir();manifest=col['manifest'];assert manifest['run_id']==draft['id']
        for item in manifest['files']:
            asset=next(a for a in col['files'] if a['id']==item['artifact_id']);assert asset['name']==item['name'] and asset['run_id']==draft['id'] and asset['project_id']==draft['project_id'];dest=export/asset['name'];assert dest.resolve().is_relative_to(export.resolve());dest.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(asset['path'],dest);assert H(dest.read_bytes())==item['sha256']
        atomic_json(export/'collection.json',manifest)
        obs=act('result',name='simulation/final-generation.traj',frame=0);assert f.submission_count()==2 and not any(l.startswith(('#SBATCH --time=','#BSUB -W ')) for l in draft['script'].splitlines());atomic_json(o.output/'report.json',{'choice':choice,'recipe':recipe,'draft':draft,'submitted':submitted,'ended':ended,'collection':{k:col[k] for k in ('files','manifest','run','magus_training')},'previews':{report_name:preview},'observations':[obs],'qe_training':report,'archive_files':len(entries)});print(submitted['job_id'],[(r['returned'],len(r['added']),r['dataset_frames']) for r in report['rounds']],len(entries))
    finally:
        for r in f.service.store.list('cluster-run'):
            src=Path(r['remote_directory']);dest=o.output/r['id'];dest.mkdir();atomic_json(dest/'run.json',r)
            for name in ('console.log','validation.stdout','validation.stderr','simulation'):
                if (src/name).is_dir():shutil.copytree(src/name,dest/name)
                elif (src/name).is_file():shutil.copyfile(src/name,dest/name)
        f.doCleanups()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('output',type=Path);p.add_argument('--relax',action='store_true');p.add_argument('--family',choices=['lsf','slurm'],required=True)
    for name in ('pw','trainer','bwrap','seed'):p.add_argument('--'+name,required=True,type=Path)
    o=p.parse_args();o.output.mkdir(exist_ok=False);run(o)
