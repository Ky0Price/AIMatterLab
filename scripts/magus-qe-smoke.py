"""Test a real PWscf binary in an independent Worker project or isolated scheduler."""
import argparse,hashlib,json,shutil,sys,time
from pathlib import Path
from runpy import run_path
from zipfile import ZipFile
import yaml
from ase.build import bulk
from ase.io import write
worker=Path(__file__).resolve().parents[1]/'backend/worker';sys.path[:0]=[str(worker),str(worker/'tests')]
from studio_worker.infrastructure.util import atomic_json


def files(work,o):
    a=bulk('Si',crystalstructure='diamond',a=5.43);b=a.copy();b.positions[1]+=[.06,-.025,.04]
    if o.mode=='relax':a.positions[0]+=[.025,.04,-.015]
    write(work/'structures.traj',a);write(work/'science.traj',[a,b]);cfg={'symbols':['Si'],'formula':[2],'MainCalculator':{'calculator':'qe','mode':'serial','jobPrefix':'QE','ppLabel':['species.UPF'],'kmesh':.18}}
    (work/f'qe-{o.mode}.yaml').write_text(yaml.safe_dump(cfg));cfg['MainCalculator']['calculator']=o.alias;(work/'science.yaml').write_text(yaml.safe_dump(cfg));shutil.copyfile(o.upf,work/'species.UPF')
    settings=' nstep=40, etot_conv_thr=1.0d-5, forc_conv_thr=2.0d-4,\n' if o.mode=='relax' else ''
    template=work/f'pw.{o.mode}';template.write_text(f"&CONTROL\n calculation='{o.mode}', restart_mode='from_scratch',\n{settings} prefix='silicon', pseudo_dir='./', outdir='./tmp',\n tstress=.true., tprnfor=.true.,\n/\n&SYSTEM\n ibrav=0, ecutwfc=22, occupations='fixed',\n");return dict(config=str(work/'science.yaml'),structures=str(work/'science.traj'),upf=str(work/'species.UPF'),**{'pw-'+o.mode:str(template)})


def verify(r,o):
    assert r['calculator']==o.alias and r['program_sha256']==hashlib.sha256(o.pw.read_bytes()).hexdigest() and r['potentials'][0]['sha256']==hashlib.sha256(o.upf.read_bytes()).hexdigest();a,b=r['frames']
    if o.mode=='relax':
        for f in (a,b):assert f['bfgs_steps']>0 and f['ionic_evaluations']>=2 and f['max_displacement_A']>.01 and f['history'][0]['energy_eV']>f['energy_eV'] and f['history'][0]['max_force_eV_A']>.1 and f['max_force_eV_A']<.01
    else:assert a['iterations']>0 and b['iterations']>0 and a['max_force_eV_A']<1e-5 and b['max_force_eV_A']>.01 and b['energy_eV']>a['energy_eV']


def local(o):
    from studio_worker.compute.service import Service
    from studio_worker.transport.routes import dispatch
    w=o.output/'inputs';w.mkdir();v=files(w,o);svc=Service(o.output/'worker',schedule=False)
    try:
        decl=json.loads(o.declaration.read_text(encoding='utf-8-sig'));env=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'QE on WSL','source_root':str(o.repo.resolve()),'python':sys.executable,'pw':str(o.pw),'magus_source':{k:decl[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id'];svc.register_project({'id':'qe','name':'Silicon SCF','policy':{'engines':['magus.calculate'],'environments':[env],'input_roots':[str(w)],'max_seconds':120}});draft=svc.prepare({'engine':'magus.calculate','gpu':0,'max_seconds':120,'idempotency_key':'qe-silicon','project_id':'qe','environment_id':env,'parameters':{'mode':o.mode},'inputs':dict(zip(['config.yaml','structures.traj','inputFold/QE/species.UPF','inputFold/QE/pw.'+o.mode],[v[k] for k in ['config','structures','upf','pw-'+o.mode]]))});rid=draft['id'];ready=svc.validate(rid);assert ready['status']=='ready',ready['validation'];dispatch(svc,'POST','/api/run/submit',{'run_id':rid});deadline=time.monotonic()+125
        while time.monotonic()<deadline:
            svc.tick();r=svc.store.run(rid)
            if r['status'] in ('failed','succeeded','cancelled'):break
            time.sleep(.15)
        assert r['status']=='succeeded',(r['status'],r.get('exit'),r.get('output_validation'));report=r['output_validation']['qe_'+o.mode];verify(report,o);assets=svc.collect(rid,[f'qe-{o.mode}.json','out.traj','calcFold/QE/output.000','calcFold/QE/output.001']);assert all(row['output_sha256'] in {a.get('sha256') for a in assets['artifacts']} for row in report['frames']);atomic_json(o.output/'report.json',{'status':'passed','draft':draft,'ended':r,'qe':report,'collection':assets});print(rid,report['frames'])
    finally:svc.close();svc.store.db.close()


def queue(o):
    from test_resource_tools import ResourceToolsTest
    from test_cluster_roadmap import IsolatedSchedulerTransport
    from studio_worker.compute.ssh_service import scheduler_profile
    f=ResourceToolsTest();f.setUp();s=IsolatedSchedulerTransport(f.root,o.family);f.scheduler=s
    try:
        svc=f.service;work=f.workspace/'workfile';v=files(work,o);key='magus-calculate-qe'+('-relax' if o.mode=='relax' else '');scheduler_profile(svc,{'id':'qe','name':'Isolated PWscf','scheduler':o.family,'queue':'short','environment':{'executables':{'python':sys.executable,'pw':str(o.pw),'bwrap':str(o.bwrap.resolve())}},'limits':{'cpus':2,'gpus':0,'memory_mb':2048},'remote_root':str(f.root/'runs'),'read_roots':[str(f.root)]});p=svc.store.get('project','research');p['policy'].update(clusters=['qe'],max_seconds=120);svc.register_project(p);recipe=next(r for r in f.call('list',f.source)['magus_recipes'] if r['id']==key)
        plan=f.call('plan',{**f.source,'request_id':'review-qe-scf','route':'custom','manifest':recipe,'project_id':'research','cluster_id':'qe','environment_id':'cluster:qe'});f.start(plan);done=run_path(str(Path(__file__).with_name('magus-queue-smoke.py')))['wait_for_test_allocation'](f,plan);assert done['status']=='active',done.get('message');svc.register_project({'id':'qe-science','name':'Silicon SCF','policy':{**p['policy'],'engines':['private.'+key]}});choice,=f.call('list',f.source)['magus_jobs'];spec={**f.source,**{k:choice[k] for k in ('activation_id','project_id','environment_id','cluster_id')},'name':'Unperturbed and displaced silicon','request_id':'run-qe-science','resources':{'cpus':1,'gpus':0,'memory_mb':512},'parameters':{},'inputs':v,'max_seconds':120};draft=f.call('magus-job',spec);act=lambda action,**kw:f.call('magus-job-action',{**f.source,'run_id':draft['id'],'action':action,**kw});submitted=act('submit');assert act('submit')['job_id']==submitted['job_id'];folder=Path(draft['remote_directory']);s.finish(submitted['job_id'],folder);ended=act('status');assert ended['status']=='succeeded',ended.get('exit');col=act('collect');preview=act('result',name=f'simulation/qe-{o.mode}.json');obs=[act('result',name='simulation/out.traj',frame=i) for i in range(2)];r=json.loads(preview['text']);verify(r,o);assert f.submission_count()==2 and not any(x.startswith(('#SBATCH --time=','#BSUB -W ')) for x in draft['script'].splitlines());z=next(x for x in col['files'] if x['name']=='simulation/qe-pw-files.zip');
        with ZipFile(z['path']) as archive:
            for row in r['frames']:
                for kind in ('input','output'):assert hashlib.sha256(archive.read(f"{kind}.{row['frame']:03d}")).hexdigest()==row[kind+'_sha256']
        atomic_json(o.output/'report.json',{'status':'passed','choice':choice,'recipe':recipe,'draft':draft,'submitted':submitted,'ended':ended,'collection':{k:col[k] for k in ('files','manifest','run')},'observations':obs,'previews':{preview['name']:preview},'qe':r});print(submitted['job_id'],r['frames'])
    finally:
        for r in f.service.store.list('cluster-run'):
            d=Path(r['remote_directory']);dest=o.output/r['id'];dest.mkdir();atomic_json(dest/'run.json',r)
            for n in ('console.log','validation.stderr','simulation'):
                if (d/n).is_dir():shutil.copytree(d/n,dest/n)
                elif (d/n).is_file():shutil.copyfile(d/n,dest/n)
        f.doCleanups()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('output',type=Path);p.add_argument('--family',choices=['slurm','lsf']);p.add_argument('--repo',type=Path);p.add_argument('--declaration',type=Path);p.add_argument('--pw',required=True,type=Path);p.add_argument('--upf',required=True,type=Path);p.add_argument('--bwrap',type=Path);p.add_argument('--mode',choices=['scf','relax'],default='scf');p.add_argument('--alias',choices=['qe','espresso'],default='qe');o=p.parse_args();o.pw=o.pw.resolve(strict=True);o.output.mkdir(exist_ok=False,parents=True);(queue if o.family else local)(o)
