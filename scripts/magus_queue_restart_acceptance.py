"""Real interrupted computation in an isolated same-host scheduler; never use production SSH."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import time

from studio_worker.infrastructure.util import atomic_json


def verify(fixture, output, setup, model):
    from ase.io import read
    from ase.calculators.emt import EMT
    import numpy as np
    import yaml
    engine='private.'+setup['manifest']['id'];svc=fixture.service;sched=fixture.scheduler
    work=fixture.workspace/'workfile';project=svc.store.get('project','research')
    science=svc.register_project({'id':'restart-science','name':'Restart science','policy':{**project['policy'],'engines':[engine]}})
    choice,=fixture.call('list',fixture.source)['magus_jobs'];family=choice['scheduler']
    cfg={'symbols':['C' if model else 'Al'],'formula':[1],'min_n_atoms':4,'max_n_atoms':4,'spacegroup':[1], 'volRatio':3,'dRatio':0.6,'initSize':8,'popSize':8,'numGen':3,'saveGood':2}
    calc={'mode':'serial','maxStep':3,'relaxLattice':False,'maxMove':0.03,'eps':1e-6}
    inputs={'config':str(work/'science.yaml')}
    if model:
        cfg.update(MainCalculator={**calc,'calculator':'nep-noselect','jobPrefix':'NEP'},MLCalculator={**calc,'calculator':'nep-noselect','jobPrefix':'ML'},DFTScf=False,DFTRelax=False,SelectDFTScf=False)
        inputs.update({'model-NEP-nep':str(work/'nep.txt'),'model-ML-nep':str(work/'ml-nep.txt')})
    else:
        cfg['MainCalculator']={**calc,'calculator':'emt','jobPrefix':'EMT'};(work/'emt.yaml').write_text('{}\n');inputs['template-EMT-emt']=str(work/'emt.yaml')
    (work/'science.yaml').write_text(yaml.safe_dump(cfg))
    draft=fixture.call('magus-job',{**fixture.source,**{k:choice[k] for k in ('project_id','cluster_id','environment_id','activation_id')},'request_id':'interrupt-01','name':'Interrupted '+family+' search','resources':{'cpus':1,'gpus':0,'memory_mb':512},'parameters':{},'max_seconds':90,'inputs':inputs})
    act=lambda rid,action,**extra:fixture.call('magus-job-action',{**fixture.source,'run_id':rid,'action':action,**extra})
    pid=draft['id'];submitted=act(pid,'submit');job=submitted['job_id'];folder=Path(draft['remote_directory']);assert fixture.submission_count()==2
    unknown=act(pid,'status');assert unknown['status']=='unknown'
    def refused(call):
        try:call()
        except (PermissionError,ValueError,FileNotFoundError):return
        raise AssertionError('Invalid restart accepted')
    refused(lambda:act(pid,'restart'));assert fixture.submission_count()==2
    # The real spool script still issues its own execution-check and nonce-bound exit receipt.
    # The fixture's cancellation command signals only the foreground MAGUS inside THIS allocation.
    name=draft['job_name'];command='squeue' if family=='slurm' else 'bjobs'
    def advertise(state):
        result=f'{job}|{state}|{name}' if family=='slurm' else f'Job <{job}>, Job Name <{name}>, Status <{state}>' + ('; TERM_OWNER: fixture' if state=='EXIT' else '')
        sched.install_command(command,"printf '%s\\n' '"+result+"'\n")
    advertise('RUNNING' if family=='slurm' else 'RUN');assert act(pid,'status')['status']=='running'
    with subprocess.Popen(['/bin/bash',str(sched.directory/f'queued-{job}.sh')],cwd=folder,env=sched.env,start_new_session=True) as batch:
        deadline=time.monotonic()+90
        while time.monotonic()<deadline and batch.poll() is None:
            log=folder/'simulation/log.txt';data=log.read_bytes() if log.exists() else b''
            if b'Generation 2' in data and b'volRatio' in data[data.rfind(b'Generation 2'):]:break
            time.sleep(.008)
        else:raise AssertionError('No native second-generation interruption point: '+(folder/'console.log').read_text()[-2000:])
        children=[batch.pid];native=[]
        for n in children:
            try:
                children.extend(map(int,Path(f'/proc/{n}/task/{n}/children').read_text().split()));args=Path(f'/proc/{n}/cmdline').read_bytes().split(b'\0')
                if b'from magus.entrypoints.main import main;main()' in args and b'search' in args and Path(f'/proc/{n}/cwd').resolve()==folder/'simulation':native.append(n)
            except FileNotFoundError:pass
        assert len(native)==1,native
        sched.install_command('scancel' if family=='slurm' else 'bkill',f'[ "$1" = {job} ] || exit 2\nkill -TERM {native[0]}\n');assert act(pid,'cancel')['cancellation']['signal_sent']
        assert batch.wait(timeout=15)!=0
    advertise('CANCELLED' if family=='slurm' else 'EXIT');parent=act(pid,'status');assert parent['status']=='cancelled' and parent['exit']['exit_code']!=0,parent
    sched.install_command(command,'exit 0\n')
    def tree(directory):return {p.relative_to(directory).as_posix():hashlib.sha256(p.read_bytes()).hexdigest() for p in directory.rglob('*') if p.is_file()}
    before=tree(folder);revoked={**science,'policy':{**science['policy'],'engines':['installation.check']}};svc.register_project(revoked);refused(lambda:act(pid,'restart'));science=svc.register_project({**svc.store.get('project',science['id']),'policy':science['policy']})
    refused(lambda:act(pid,'restart',name='/tmp/other'));draft=act(pid,'restart');cid=draft['id'];assert act(pid,'restart')['id']==cid and draft['status']=='draft' and cid!=pid
    assert not any(s.startswith(('#SBATCH --time=','#BSUB -W ')) for s in draft['script'].splitlines());assert fixture.submission_count()==2
    state=draft['bound_invocation']['owner']['restart'];assert state['parent_job_id']==job and state['generation']==2
    assert all(before['simulation/'+k]==v for k,v in state['files'].items());assert draft['resources']==parent['resources']
    other=fixture.root/'other-input';other.mkdir();svc.register_project({**science,'policy':{**science['policy'],'input_roots':[str(other)]}});refused(lambda:act(cid,'submit'));science=svc.register_project({**svc.store.get('project',science['id']),'policy':science['policy']})
    submit=act(cid,'submit');childjob=submit['job_id'];assert childjob!=job and childjob==act(cid,'submit')['job_id'];child=Path(draft['remote_directory']);result=sched.finish(childjob,child);ended=act(cid,'status')
    assert ended['status']=='succeeded',((child/'console.log').read_text()[-2500:],result.stderr[-2000:]);assert before==tree(folder) and fixture.submission_count()==3
    refused(lambda:act(cid,'restart'));collect=act(cid,'collect');receipt=act(cid,'result',name='simulation/magus-receipt.json');native=json.loads(receipt['text']);proof=native['output_validation']['restart'];assert (proof['from_generation'],proof['last_generation'])==(2,3) and native['argv'][-1]=='--restart' and native['restart_preflight']['status']=='passed' and all(native['restart_preflight']['populations'].values())
    if model:
        from pynep.calculate import NEP
        calculator=NEP(str(model));assert '--use-ml' in native['argv'] and len(native['models'])==2
    else:calculator=EMT()
    rows=[]
    for n in (2,3):
        frames=read(child/f'simulation/results/gen{n}.traj',':');errors=[]
        for atoms in frames:
            e,f=atoms.info['energy'],atoms.info['forces'];atoms.calc=calculator;errors.append((abs(e-atoms.get_potential_energy()),float(np.abs(f-atoms.get_forces()).max())))
        err=np.max(errors,axis=0);assert err[0]<1e-6 and err[1]<1e-5;rows.append({'generation':n,'frames':len(frames),'max_energy_error_eV':err[0],'max_force_error_eV_A':err[1]})
    assert 'simulation/final-generation.traj' in {f['name'] for f in collect['files']}
    report={'scope':'Real native search and interruption; isolated scheduler transport, no SSH network','status':'passed','choice':choice,'recipe':setup['manifest'],'parent':parent,'draft':draft,'submitted':submit,'ended':ended,'collection':{k:collect[k] for k in ('files','manifest')},'previews':{'simulation/magus-receipt.json':receipt},'native':native,'rows':rows,'original_directory_unchanged':len(before),'submissions':{'setup':1,'original':1,'restart':1}}
    atomic_json(output/'restart.json',report);print(family,rows,flush=True)
