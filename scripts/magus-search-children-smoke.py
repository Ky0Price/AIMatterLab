"""Exercise the SSH job-service broker via desktop APIs; use disposable Slurm/LSF commands only."""
import argparse
from collections import Counter
import json
import os
from pathlib import Path
import shlex
import signal
import subprocess
import sys
import time

worker=Path(__file__).resolve().parents[1]/'backend/worker';sys.path[:0]=[str(worker),str(worker/'tests')]
from test_resource_tools import ResourceToolsTest
from test_cluster_roadmap import IsolatedSchedulerTransport
from studio_worker.compute.ssh_service import scheduler_profile
from studio_worker.infrastructure.util import atomic_json
from studio_worker.tools import magus_child_service as broker
from studio_worker.tools.resource_tool_manifest import file_receipt


class Scheduler(IsolatedSchedulerTransport):
    def __init__(self,root,family):
        super().__init__(root,family);self.family=family;self.processes={};self.lost=None;self.lose_next=False
        self.env.update(OPENBLAS_NUM_THREADS='1',OMP_NUM_THREADS='1',MKL_NUM_THREADS='1',JOB_SYSTEM=family.upper())
        self.install_command('squeue' if family=='slurm' else 'bjobs',f'''id='';for x in "$@"; do case "$x" in *[!0-9]*|'') ;; *) id=$x;; esac; done
[ -n "$id" ] && [ -f {shlex.quote(str(root))}/state-$id ] && cat {shlex.quote(str(root))}/state-$id || true''')
        self.install_command('scancel' if family=='slurm' else 'bkill',f'''case "$1" in ''|*[!0-9]*) exit 2;; esac
cd {shlex.quote(str(root))}
printf '%s\\n' "$1" >> cancelled
if [ -f pid-$1 ]; then /bin/kill -TERM -- -"$(cat pid-$1)" || true; fi
cat cancel-$1 > state-$1''')

    def run(self,script,data=None,timeout=40):
        result=super().run(script,data,timeout)
        if data and self.lose_next:
            self.lose_next=False;self.lost=self.calls.read_text().splitlines()[-1].split('\t')[0];raise ConnectionError('Lost accepted job receipt')
        return result

    def advance(self,cl,held=False):
        for line in self.calls.read_text().splitlines():
            jid,d=line.split('\t');folder=Path(d);r=cl.raw(folder.name);state=self.directory/('state-'+jid);name=r['job_name'];lsf=self.family=='lsf'
            def status(s):return (f'Job <{jid}>, Job Name <{name}>, Status <{s}>'+('; TERM_OWNER: fixture' if s=='EXIT' else '') if lsf else f'{jid}|{s}|{name}')+'\n'
            if not state.exists():
                state.write_text(status('PEND' if lsf else 'PENDING'));(self.directory/('cancel-'+jid)).write_text(status('EXIT' if lsf else 'CANCELLED'))
            if 'CANCELLED' in state.read_text() or 'TERM_OWNER' in state.read_text():continue
            if not (held and broker.owner(r)['kind']=='magus-generation-child') and jid not in self.processes:
                proc=subprocess.Popen(['/bin/bash',str(self.directory/('queued-'+jid+'.sh'))],cwd=folder,env={**self.env,'CUDA_VISIBLE_DEVICES':'0' if r['resources']['gpus']==1 else ''},start_new_session=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL);self.processes[jid]=proc
                (self.directory/('pid-'+jid)).write_text(str(proc.pid));state.write_text(status('RUN' if lsf else 'RUNNING'))
            if r['status'] not in ('succeeded','failed','cancelled'):cl.poll(r['id'])

    def close(self):
        for proc in self.processes.values():
            if proc.poll() is None:os.killpg(proc.pid,signal.SIGTERM)
        for proc in self.processes.values():proc.wait(timeout=5)


def science(root,model,children):
    from ase.calculators.emt import EMT
    from ase.io import read
    import numpy as np
    from hashlib import sha256
    if model:
        from pynep.calculate import NEP
        calculator=NEP(str(model))
    else:calculator=EMT()
    def geometry(a):return sha256(b''.join(np.asarray(v,dtype=d).tobytes() for v,d in ((a.numbers,'<i4'),(a.pbc,'B'),(a.cell,'<f8'),(a.positions,'<f8')))).hexdigest()
    rows=[]
    for gen in (1,2):
        initial=read(root/f'results/init{gen}.traj',':');final=read(root/f'results/gen{gen}.traj',':');merged=[]
        for c in children:
            if c['chunk'].split('/')[1]==('init1' if gen==1 else 'fill2'):
                raw=read(root/c['chunk']/'raw.traj',':');assert len(raw)==c['written'];merged.extend(map(geometry,raw))
        assert len(merged)==(8 if gen==1 else 4) and not(Counter(merged)-Counter(map(geometry,initial)))
        errors=[]
        for a in final:
            assert a.get_chemical_symbols()==['C' if model else 'Al']*4
            e,f=a.info['energy'],a.info['forces'];a.calc=calculator;errors.append([abs(e-a.get_potential_energy()),float(np.max(abs(f-a.get_forces())))])
        worst=np.max(errors,axis=0);assert worst[0]<1e-6 and worst[1]<1e-5
        rows.append({'generation':gen,'exact_queued_geometry_matches':len(merged),'incoming_frames':len(initial),'selected_frames':len(final),'max_energy_error_eV':float(worst[0]),'max_force_error_eV_A':float(worst[1])})
    return rows


def main(opts):
    import yaml,shutil
    opts.output.mkdir(parents=True,exist_ok=False);f=ResourceToolsTest();f.setUp();s=Scheduler(f.root,opts.family);f.scheduler=s
    try:
        svc=f.service;cl=svc.clusters;work=f.workspace/'workfile'
        gpu=int(opts.trainer is not None)
        if gpu and (not opts.model or opts.controls):raise ValueError('Training fixture requires a reference carbon model and its dedicated GPU test')
        scheduler_profile(svc,{'id':'chunks','name':'Isolated queue','scheduler':opts.family,'queue':'short','environment':{'executables':{'python':sys.executable,'bwrap':str(opts.bwrap.resolve(strict=True)),**({'nep':str(opts.trainer.resolve(strict=True))} if gpu else {})},'variables':{}},'limits':{'cpus':2,'gpus':gpu,'memory_mb':2048},'remote_root':str(f.root/'runs'),'read_roots':[str(f.root)]})
        project=svc.store.get('project','research');project['policy'].update(clusters=['chunks'],max_seconds=240,max_concurrent=3);svc.register_project(project)
        fn='search-queue'+('-train-nep' if gpu else '-ml-nep' if opts.model else '');key='magus-'+fn;engine='private.'+key
        config={'symbols':['C' if opts.model else 'Al'],'formula':[1],'min_n_atoms':4,'max_n_atoms':4,'spacegroup':[1],'volRatio':3,'dRatio':.6,'initSize':8,'popSize':8,'numGen':2,'randRatio':.5,'saveGood':2,'generator':{'mode':'parallel','queueName':'short','numCore':1,'numParallel':2}}
        calc={'jobPrefix':'NEP' if opts.model else 'EMT','calculator':'nep-noselect' if opts.model else 'emt','mode':'serial','maxStep':2,'relaxLattice':False};config['MainCalculator']=calc;inputs={'config':str(work/'experiment.yaml')}
        if opts.model:
            assert file_receipt(opts.model)['sha256']=='add6b3f64fdd3cecebb3aae511816fe4183e4c4a22b058f108f3f0ea1c531623'
            for p,n in [('NEP','nep.txt'),('ML','ml-nep.txt')]:shutil.copyfile(opts.model,work/n);inputs['model-'+p+'-nep']=str(work/n)
            config.update(MLCalculator={**calc,'jobPrefix':'ML'},DFTScf=False,DFTRelax=False,SelectDFTScf=False)
        else:(work/'emt.yaml').write_text('{}\n');inputs['template-EMT-emt']=str(work/'emt.yaml')
        if gpu:
            from ase.build import bulk
            from pynep.calculate import NEP
            from pynep.io import dump_nep
            initial=[];reference=NEP(str(opts.model))
            for delta in (.02,.05):
                a=bulk('C','diamond',a=3.567,cubic=True);a.positions[0,2]+=delta;a.calc=reference
                a.info.update(energy=a.get_potential_energy(),forces=a.get_forces(),stress=a.get_stress());initial.append(a)
            dump_nep(str(work/'train.xyz'),initial);del inputs['model-ML-nep'];inputs['train-ML-xyz']=str(work/'train.xyz')
            config.update(minVolume=24,maxVolume=32,dRatio=.82,DFTScf=True,initNum=3,minNum=2,poolSize=4,MLCalculator={**calc,'calculator':'nep','jobPrefix':'ML','initTimes':1,'generation':100,'neuron':8,'cutoff':[4,3]})
        (work/'experiment.yaml').write_text(yaml.safe_dump(config));(work/(fn+'.yaml')).write_text(yaml.safe_dump({**config,'initSize':4,'popSize':4,'numGen':1,'saveGood':1}))
        recipe=next(r for r in f.call('list',f.source)['magus_recipes'] if r['id']==key)
        row=f.call('plan',{**f.source,'request_id':'nested-setup','route':'custom','manifest':recipe,'project_id':'research','cluster_id':'chunks','environment_id':'cluster:chunks'});f.start(row)
        def wait(test,held=False,hook=None):
            deadline=time.monotonic()+65
            while time.monotonic()<deadline:
                s.advance(cl,held);broker.tick(svc)
                if hook:hook()
                value=test()
                if value:return value
                time.sleep(.12)
            raise TimeoutError([(r['name'],r['status'],r.get('generation_issue')) for r in svc.store.list('cluster-run')])
        def setup():
            item=f.call('status',f.ref(row));return item if item['status'] in ('failed','active') else None
        active=wait(setup);assert active['status']=='active',active.get('message');assert f.submission_count()==3+2*gpu
        science_project=svc.register_project({'id':'nested-science','name':'Independent nested search','policy':{**project['policy'],'engines':[engine]}})
        choice,=f.call('list',f.source)['magus_jobs'];data={**f.source,'activation_id':choice['activation_id'],'project_id':'nested-science','environment_id':'cluster:chunks','cluster_id':'chunks','name':'Two generation search','request_id':'nested-success','parameters':{'fanout':2,'max_children':4+2*gpu},'resources':{'cpus':1,'gpus':gpu,'memory_mb':512},'max_seconds':180,'inputs':inputs}
        act=lambda rid,action,**extra:f.call('magus-job-action',{**f.source,'run_id':rid,'action':action,**extra})
        draft=f.call('magus-job',data);pid=draft['id'];submitted=act(pid,'submit');root=Path(draft['remote_directory'])/'simulation'
        # Revoke the engine after accepting the parent but before any generation child can be submitted.
        svc.register_project({**science_project,'policy':{**science_project['policy'],'engines':['installation.check']}})
        wait(lambda:(root/'generation-requests/0001.json').is_file());broker.tick(svc);assert f.submission_count()==4+2*gpu and not broker.children(svc,pid)
        svc.register_project({**svc.store.get('project','nested-science'),'policy':science_project['policy']});s.lose_next=True
        def terminal():
            r=cl.raw(pid);return r if r['status'] in ('succeeded','failed','cancelled') else None
        reopened=[]
        def reopen():
            nonlocal svc,cl
            if not (opts.controls and s.lost and not reopened):return
            unknown=next(c for c in broker.children(svc,pid) if c['status']=='unknown' and not c['job_id']);old=svc.root
            svc.close();svc.store.db.close()
            from studio_worker.compute.service import Service
            svc=Service(old,schedule=False);svc.ssh_service_mode=True;f.service=svc;cl=svc.clusters;cl.transport=lambda profile:s;reopened.append(unknown['id']);f.addCleanup(svc.store.db.close);f.addCleanup(svc.close)
            assert cl.raw(unknown['id'])['submit_attempted'] and cl.raw(unknown['id'])['status']=='unknown'
            before=f.submission_count();broker.tick(svc);assert f.submission_count()==before
            try:cl.submit(unknown['id'])
            except PermissionError:pass
            else:raise AssertionError('Direct dispatch of an owned child allowed')
        ended=wait(terminal,hook=reopen);assert ended['status']=='succeeded',((root.parent/'console.log').read_text()[-2500:],ended.get('generation_issue'));ended=act(pid,'status');family=broker.children(svc,pid);assert len(family)==4+2*gpu and f.submission_count()==8+4*gpu and s.lost in {r['job_id'] for r in family} and all(r['magus_delivered'] for r in family)
        evidence=json.loads((root/'search-children.json').read_bytes());rows=science(root,opts.model,evidence['children']);collection=act(pid,'collect');preview=act(pid,'result',name='simulation/search-children.json');assert json.loads(preview['text'])==evidence
        report={'scope':'Real fixed MAGUS via production Worker resource API and child reconciler; local scheduler simulation, not a production SSH connection','status':'passed','choice':choice,'recipe':recipe,'draft':draft,'submitted':submitted,'ended':ended,'collection':{k:collection[k] for k in ('run','files','manifest')},'previews':{preview['name']:preview},'observations':[act(pid,'result',name='simulation/final-generation.traj',frame=0)],'generations':rows,'children':evidence['children'],'setup_submissions':3+2*gpu,'science_submissions':5+2*gpu,'lost_receipt_recovered_job_id':s.lost,'dispatches_while_engine_revoked':0}
        if gpu:
            from magus_pool_validation import validate_training
            assert all(c['resources']['gpus']==0 and not c['bound_invocation']['version'].get('magus_trainer') for c in family)
            report['training_pool']=validate_training(root,opts.model,evidence['children'],collection['magus_training'],opts.output/'science');report['collection']['magus_training']=collection['magus_training']
        if opts.controls:
            assert len(reopened)==1 and cl.raw(reopened[0])['job_id']==s.lost;report['worker_reopened_with_unknown_child']=reopened[0]
            low=f.call('magus-job',{**data,'request_id':'limited-total','parameters':{'fanout':2,'max_children':2}});low_id=low['id'];count=f.submission_count();act(low_id,'submit');wait(lambda:cl.raw(low_id)['status']=='failed');assert len(broker.children(svc,low_id))==2 and f.submission_count()==count+3;report['limited_search']={'status':'failed','max_children':2,'actual_children':2}
            stop=f.call('magus-job',{**data,'request_id':'nested-stop'});sid=stop['id'];act(sid,'submit');wait(lambda:len(broker.children(svc,sid))==2,held=True);s.advance(cl,True);cs=broker.children(svc,sid);assert all(c['identity_verified'] for c in cs)
            count=f.submission_count();cancel=act(sid,'cancel');assert cancel['cancellation']['signal_sent'];wait(lambda:len((s.directory/'cancelled').read_text().splitlines())==3,held=True);broker.tick(svc);assert f.submission_count()==count
            ids=(s.directory/'cancelled').read_text().splitlines();assert set(ids)=={cl.raw(sid)['job_id'],*(c['job_id'] for c in cs)};report['cancelled_original_job_ids']=ids
        atomic_json(opts.output/'report.json',report);print(opts.family,rows,'original recovered',s.lost,report.get('cancelled_original_job_ids'),flush=True)
    finally:
        for r in f.service.store.list('cluster-run'):
            d=Path(r['remote_directory']);dst=opts.output/r['id'];dst.mkdir(exist_ok=True);atomic_json(dst/'run.json',r)
            if gpu and (d/'simulation/mlFold/ML').is_dir():
                shutil.copytree(d/'simulation',dst/'simulation',dirs_exist_ok=True)
            for n in ('console.log','validation.stderr','simulation/log.txt','simulation/search-children.json'):
                if (d/n).is_file():shutil.copyfile(d/n,dst/Path(n).name)
        s.close();f.doCleanups()

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('output',type=Path);p.add_argument('--family',choices=('lsf','slurm'),required=True);p.add_argument('--bwrap',type=Path,required=True);p.add_argument('--model',type=Path);p.add_argument('--trainer',type=Path);p.add_argument('--controls',action='store_true');main(p.parse_args())
