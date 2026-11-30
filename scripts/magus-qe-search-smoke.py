"""Exercise a fresh two-generation PWscf search; queue tests run only on isolated local schedulers."""
import argparse
import hashlib
import json
import shutil
import sys
import time
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile
import yaml

worker=Path(__file__).resolve().parents[1]/'backend/worker'
sys.path[:0]=[str(worker),str(worker/'tests')]
from studio_worker.infrastructure.util import atomic_json


def inputs(work,opts):
    cfg={'symbols':['Si'],'formula':[2],'min_n_atoms':2,'max_n_atoms':2,'spacegroup':[1],'minVolume':36,'maxVolume':45,'volRatio':2,'dRatio':.72,'popSize':4,'saveGood':2,'initSize':3,'numGen':2,'randRatio':.5,'MainCalculator':{'calculator':opts.alias,'mode':'serial','jobPrefix':'QE','ppLabel':['species.UPF'],'kmesh':.18,'pressure':2}}
    (work/'qe-science.yaml').write_text(yaml.safe_dump(cfg));(work/'qe-search.yaml').write_text(yaml.safe_dump({**cfg,'numGen':1,'initSize':2}));shutil.copyfile(opts.upf,work/'species.UPF');(work/'pw.relax').write_text("&CONTROL\n calculation='relax', restart_mode='from_scratch',\n nstep=75, etot_conv_thr=1.0d-5, forc_conv_thr=2.0d-3,\n prefix='silicon', pseudo_dir='./',outdir='./tmp',\n tstress=.true., tprnfor=.true.,\n/\n&SYSTEM\n ibrav=0,ecutwfc=22,occupations='smearing',smearing='gaussian',degauss=0.008,\n");return {'config':str(work/'qe-science.yaml'),'pw-relax':str(work/'pw.relax'),'upf':str(work/'species.UPF')}


def verify(report,opts):
    assert report['mode']=='qe-search' and report['calculator']==opts.alias and report['pressure_GPa']==2
    assert report['program_sha256']==hashlib.sha256(opts.pw.read_bytes()).hexdigest() and report['potentials'][0]['sha256']==hashlib.sha256(opts.upf.read_bytes()).hexdigest()
    g1,g2=report['generations'];known=set(g1['population'])|set(g1['keep']);assert all(c['status']=='converged' for c in g1['candidates']+g2['candidates']);assert any(c['parents'] and set(c['parents'])<=known for c in g2['candidates']);assert len(report['best'])==2 and report['best'][-1] in g2['good'];assert any(c['bfgs_steps']>0 for c in g1['candidates']+g2['candidates'])


def local(o):
    from studio_worker.compute.service import Service
    from studio_worker.transport.routes import dispatch
    w=o.output/'inputs';w.mkdir();v=inputs(w,o);svc=Service(o.output/'worker',schedule=False)
    try:
        decl=json.loads(o.declaration.read_text(encoding='utf-8-sig'));reg={'name':'PWscf search','source_root':str(o.repo.resolve()),'python':sys.executable,'pw':str(o.pw),'magus_source':{k:decl[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}}
        env=dispatch(svc,'POST','/api/tool-magus/environment',reg,admin=True)['environment_id'];svc.register_project({'id':'si-search','name':'Si search','policy':{'engines':['magus.search'],'environments':[env],'input_roots':[str(w)],'max_seconds':180}})
        draft=svc.prepare({'engine':'magus.search','gpu':0,'max_seconds':180,'idempotency_key':'separate-qe-search','project_id':'si-search','environment_id':env,'parameters':{},'inputs':{'config.yaml':v['config'],'inputFold/QE/pw.relax':v['pw-relax'],'inputFold/QE/species.UPF':v['upf']}});rid=draft['id'];ready=svc.validate(rid);assert ready['status']=='ready',ready['validation'];dispatch(svc,'POST','/api/run/submit',{'run_id':rid});end=time.monotonic()+190
        while time.monotonic()<end:
            svc.tick();r=svc.store.run(rid)
            if r['status'] in ('failed','succeeded','cancelled'):break
            time.sleep(.2)
        assert r['status']=='succeeded',(r['status'],r.get('exit'),r.get('output_validation'));report=r['output_validation']['qe_search'];verify(report,o);collection=svc.collect(rid,['qe-search.json','results/gen2.traj','results/best.traj']);atomic_json(o.output/'report.json',{'draft':draft,'ended':r,'qe':report,'collection':collection});print(rid,report['best'])
    finally:svc.close();svc.store.db.close()


def queue(o):
    from test_resource_tools import ResourceToolsTest
    from test_cluster_roadmap import IsolatedSchedulerTransport
    from studio_worker.compute.ssh_service import scheduler_profile
    f=ResourceToolsTest();f.setUp();sched=IsolatedSchedulerTransport(f.root,o.family);f.scheduler=sched
    try:
        svc=f.service;v=inputs(f.workspace/'workfile',o);key='magus-search-qe';scheduler_profile(svc,{'id':'qes','name':'Isolated PWscf search','scheduler':o.family,'queue':'short','environment':{'executables':{'python':sys.executable,'pw':str(o.pw),'bwrap':str(o.bwrap.resolve())}},'limits':{'cpus':2,'gpus':0,'memory_mb':2048},'remote_root':str(f.root/'runs'),'read_roots':[str(f.root)]});project=svc.store.get('project','research');project['policy'].update(clusters=['qes'],max_seconds=180);svc.register_project(project)
        recipe=next(r for r in f.call('list',f.source)['magus_recipes'] if r['id']==key);plan=f.call('plan',{**f.source,'request_id':'review-queue-qes','route':'custom','manifest':recipe,'project_id':'research','cluster_id':'qes','environment_id':'cluster:qes'});f.start(plan);done=run_path(str(Path(__file__).with_name('magus-queue-smoke.py')))['wait_for_test_allocation'](f,plan);assert done['status']=='active',done
        svc.register_project({'id':'qes-science','name':'Independent silicon search','policy':{**project['policy'],'engines':['private.'+key]}});choice,=f.call('list',f.source)['magus_jobs'];draft=f.call('magus-job',{**f.source,**{k:choice[k] for k in ('activation_id','project_id','environment_id','cluster_id')},'name':'Si DFT search','request_id':'qes-search-science','resources':{'cpus':1,'gpus':0,'memory_mb':512},'parameters':{},'inputs':v,'max_seconds':180});act=lambda action,**kw:f.call('magus-job-action',{**f.source,'run_id':draft['id'],'action':action,**kw});submitted=act('submit');assert submitted['job_id']==act('submit')['job_id'];sched.finish(submitted['job_id'],Path(draft['remote_directory']));ended=act('status');assert ended['status']=='succeeded',ended.get('exit');col=act('collect');preview=act('result',name='simulation/qe-search.json');report=json.loads(preview['text']);verify(report,o);obs=act('result',name='simulation/final-generation.traj',frame=0)
        arc=next(a for a in col['files'] if a['name']=='simulation/qe-search-files.zip');
        with ZipFile(arc['path']) as z:
            assert set(z.namelist())==report['files'].keys() and all(hashlib.sha256(z.read(n)).hexdigest()==h for n,h in report['files'].items())
        assert f.submission_count()==2 and not any(l.startswith(('#SBATCH --time=','#BSUB -W ')) for l in draft['script'].splitlines())
        atomic_json(o.output/'report.json',{'choice':choice,'recipe':recipe,'draft':draft,'submitted':submitted,'ended':ended,'collection':{k:col[k] for k in ('files','manifest','run')},'previews':{preview['name']:preview},'observations':[obs],'qe':report});print(submitted['job_id'],report['best'])
    finally:
        for r in f.service.store.list('cluster-run'):
            src=Path(r['remote_directory']);dest=o.output/r['id'];dest.mkdir();atomic_json(dest/'run.json',r)
            for name in ('simulation','console.log','validation.stderr'):
                if (src/name).is_dir():shutil.copytree(src/name,dest/name)
                elif (src/name).is_file():shutil.copyfile(src/name,dest/name)
        f.doCleanups()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('output',type=Path);p.add_argument('--family',choices=['slurm','lsf']);p.add_argument('--repo',type=Path);p.add_argument('--declaration',type=Path);p.add_argument('--pw',required=True,type=Path);p.add_argument('--upf',required=True,type=Path);p.add_argument('--bwrap',type=Path);p.add_argument('--alias',choices=['qe','espresso'],default='qe');o=p.parse_args();o.pw=o.pw.resolve(strict=True);o.output.mkdir(exist_ok=False,parents=True);(queue if o.family else local)(o)
