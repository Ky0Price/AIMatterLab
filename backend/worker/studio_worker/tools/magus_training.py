"""Run MAGUS's native NEP trainer in the already allocated GPU job, never on a login node.

The pinned plugin delegates precisely one `nep < nep.in` operation. This adapter implements
that job-manager operation with a supervised child process; MAGUS still selects data, writes
nep.in, updates train/test.xyz, reloads the trained potential and advances its generations.
"""
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path


def digest(path):
    if path.resolve(strict=True)!=path or not path.is_file():
        raise ValueError('Expected a regular file at the reviewed path: '+str(path))
    h=hashlib.sha256()
    with path.open('rb') as f:
        while chunk:=f.read(1024*1024):h.update(chunk)
    return h.hexdigest()


def check_config(settings, directory, symbols, train_options):
    import math
    from ase.data import atomic_numbers
    if not isinstance(symbols,list) or not symbols or any(not isinstance(s,str) or not atomic_numbers.get(s) for s in symbols):
        raise ValueError('Specify the chemical elements used to generate the NEP training input')
    if not isinstance(settings,dict) or settings.get('calculator')!='nep' or settings.get('mode')!='serial':
        raise ValueError('This training route requires MLCalculator: nep in the reviewed parent GPU allocation')
    prefix=settings.get('jobPrefix')
    if not isinstance(prefix,str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,63}',prefix):raise ValueError('Invalid ML calculator stage directory')
    for key,default,lo,hi in [('initTimes',2,0,1000),('generation',1000,1,10000000),('version',4,3,4),('neuron',30,1,100)]:
        v=settings.get(key,default)
        if type(v) is not int or not lo<=v<=hi:raise ValueError('Invalid native NEP training option: '+key)
    cutoff=settings.get('cutoff',[5,5]);
    if not isinstance(cutoff,list) or len(cutoff)!=2 or not all(type(v) in (int,float) and math.isfinite(v) and v>0 for v in cutoff):raise ValueError('NEP training requires two positive finite cutoffs')
    if train_options.get('SelectDFTScf'):
        raise ValueError('This pinned NEP plugin lacks expand_perturb and train(curgen=...), which SelectDFTScf requires; use DFTScf or DFTRelax instead')
    if train_options.get('DFTScf') and train_options.get('DFTRelax'):raise ValueError('Choose one reference correction; MAGUS gives DFTScf precedence over DFTRelax')
    epochs=settings.get('initTimes',2)
    if epochs and (type(train_options.get('poolSize')) is not int or not 1<=train_options['poolSize']<=1000):raise ValueError('Initial training needs an explicit poolSize between 1 and 1000')
    if train_options.get('DFTScf') and any(type(train_options.get(k)) is not int or train_options[k]<1 for k in ('initNum','minNum')):raise ValueError('Native DFTScf uses explicit positive initNum and minNum')
    folder=directory/'inputFold'/prefix
    if not epochs and (not (folder/'nep.txt').is_file() or not (train_options.get('DFTScf') or train_options.get('DFTRelax'))):raise ValueError('With initTimes: 0, select an initial model and enable a reference correction to train')
    data=folder/'train.xyz'
    if data.resolve()!=data or not data.is_file() or not 0<data.stat().st_size<=128*1024*1024:raise ValueError('Bind a labeled initial NEP train.xyz for the training stage')
    count=labeled_frames(data,symbols)
    return {'stage':prefix,'dataset':data.relative_to(directory).as_posix(),'sha256':digest(data),'frames':count,'scope':'initial labeled dataset; native test.xyz reuses training data, not an independent test set'}


def labeled_frames(path,symbols):
    # Use the pinned PyNEP decoder per frame. Truncated/invalid atom counts must
    # not make its file reader try to allocate that many empty lines at EOF.
    import numpy as np
    from pynep.io import Proc_block
    count=0
    with path.open('r',encoding='utf-8') as stream:
        while first:=stream.readline(256):
            if not first.strip():continue
            if not re.fullmatch(r'[1-9][0-9]{0,6}',first.strip()):raise ValueError('Invalid NEP atom count')
            lines=[first]
            for _ in range(int(first)+1):
                line=stream.readline(65537)
                if not line or len(line)>65536:raise ValueError('Truncated or oversized training frame')
                lines.append(line)
            try:
                atoms=Proc_block(lines);forces=atoms.info['forces']
                valid=(not set(atoms.get_chemical_symbols())-set(symbols) and np.isfinite(atoms.positions).all() and np.isfinite(atoms.cell).all() and
                       np.isfinite(float(atoms.info['energy'])) and np.shape(forces)==(len(atoms),3) and np.isfinite(forces).all())
            except (KeyError,ValueError,RuntimeError,IndexError,TypeError) as exc:
                raise ValueError('Invalid structure or missing training labels: '+str(exc)) from exc
            if not valid:raise ValueError('NEP training requires finite labels and the configured elements')
            count+=1
    if not count:raise ValueError('The training dataset contains no labeled configurations')
    return count


class AllocationTrainer:
    def __init__(self,root,stage,program,expected,*,save_models=False):
        self.save_models=save_models
        self.work=root/'mlFold'/stage;self.program=program;self.expected=expected;self.iteration=0

    def sub(self,content,*,name,file,out,err):
        if (content,name,file,out,err)!=('nep < nep.in','train','train.sh','train-out','train-err') or Path.cwd()!=self.work or digest(self.program)!=self.expected:
            raise ValueError('Native training request or executable differs from the reviewed allocation')
        self.iteration+=1;run=self.work/f'training-{self.iteration:04d}';run.mkdir()
        before=self.work/'nep.txt';prior=digest(before) if before.exists() else None
        state={'scope':'process in parent allocation','trainer_sha256':self.expected,'iteration':self.iteration,'started_at':time.time(),
               'inputs':{f:digest(self.work/f) for f in ('nep.in','train.xyz','test.xyz')},'prior_model_sha256':prior,
               'cuda_visible_devices':os.environ.get('CUDA_VISIBLE_DEVICES'),'training_bytes':(self.work/'train.xyz').stat().st_size}
        if self.save_models:
            import yaml
            symbols=yaml.safe_load((self.work.parents[1]/'config.yaml').read_bytes())['symbols']
            state['labeled_frames']=labeled_frames(self.work/'train.xyz',symbols)
        if state['inputs']['train.xyz']!=state['inputs']['test.xyz']:
            raise ValueError('Native NEP training and test copies differ; refusing a partial dataset update')
        def record():
            p=run/'receipt.tmp';p.write_text(json.dumps(state,sort_keys=True,allow_nan=False));os.replace(p,run/'receipt.json')
        with (self.work/'nep.in').open('rb') as stdin,(run/out).open('xb') as stdout,(run/err).open('xb') as stderr:
            # Inherit the parent's process group, allocation and CUDA device restrictions.
            proc=subprocess.Popen([str(self.program)],stdin=stdin,stdout=stdout,stderr=stderr)
            state.update(pid=proc.pid,status='running');record();code=proc.wait()
        state.update(exit_code=code,finished_at=time.time(),status='failed');record()
        if code:raise RuntimeError(f'NEP trainer exited {code}; see {run.name}/{err} and {out}')
        after=digest(before)
        if after==prior:raise ValueError('The trainer did not write a new potential')
        if self.save_models:
            import shutil
            with before.open('rb') as src,(run/'nep.txt').open('xb') as dst:shutil.copyfileobj(src,dst)
            if digest(run/'nep.txt')!=after:raise ValueError('Training round potential changed before archival')
        state.update(status='passed',model_sha256=after,loss_sha256=digest(self.work/'loss.out'));record()

    def wait_jobs_done(self,_interval):pass  # sub waits for this one native foreground training task.
    def clear(self):pass


def observe_training(directory,config,identity):
    import math
    stage=config['MLCalculator']['jobPrefix'];root=directory/'mlFold'/stage
    epochs=config['MLCalculator'].get('initTimes',2)
    expected=epochs + (config['numGen'] if config.get('DFTScf') or config.get('DFTRelax') else 0)
    artifacts={};rows=[]
    def add(path):
        ident=identity(path,directory);artifacts[path.relative_to(directory).as_posix()]=ident;return ident['sha256']
    wanted=os.environ['AIMATTERLAB_NEP_SHA256']
    previous=None
    initial=directory/'inputFold'/stage/'nep.txt'
    if initial.exists():previous=identity(initial,directory)['sha256']
    if not expected or len(list(root.glob('training-*/receipt.json')))!=expected:raise ValueError('Native NEP training round count differs from the selected search')
    for i in range(1,expected+1):
        receipt=root/f'training-{i:04d}'/'receipt.json';add(receipt)
        if receipt.stat().st_size>4096:raise ValueError('Oversized trainer receipt')
        record=json.loads(receipt.read_bytes())
        if (record['iteration']!=i or record['status']!='passed' or record['exit_code']!=0 or record['trainer_sha256']!=wanted or
                record['cuda_visible_devices']!=os.environ.get('CUDA_VISIBLE_DEVICES') or
                record['prior_model_sha256']!=previous or record['model_sha256']==previous):raise ValueError('Invalid native training history')
        previous=record['model_sha256'];rows.append(record)
    model=root/'nep.txt';model_sha=add(model);loss_sha=add(root/'loss.out')
    if model_sha!=previous or loss_sha!=rows[-1]['loss_sha256']:raise ValueError('Final training artifacts changed')
    for name,sha in rows[-1]['inputs'].items():
        if name not in ('train.xyz','test.xyz','nep.in') or add(root/name)!=sha:raise ValueError('Final training inputs changed')
    last=(root/'loss.out').read_text().splitlines()[-1].split()
    if len(last)<7 or not all(math.isfinite(float(x)) for x in last):raise ValueError('Missing or nonfinite native trainer loss')
    final=labeled_frames(root/'train.xyz',config['symbols'])
    timeline=[]
    if config.get('generator',{}).get('mode')=='parallel':
        count=labeled_frames(directory/'inputFold'/stage/'train.xyz',config['symbols']);cursor=0;h=hashlib.sha256()
        with (root/'train.xyz').open('rb') as data:
            for r in rows:
                pos=r.get('training_bytes');total=r.get('labeled_frames');round_model=root/f"training-{r['iteration']:04d}"/'nep.txt'
                if type(pos) is not int or not cursor<=pos<=(root/'train.xyz').stat().st_size or type(total) is not int or not count<=total<=final:raise ValueError('Inconsistent NEP dataset timeline')
                while cursor<pos:
                    block=data.read(min(pos-cursor,1024*1024))
                    if not block:raise ValueError('Truncated native NEP dataset')
                    h.update(block);cursor+=len(block)
                if h.hexdigest()!=r['inputs']['train.xyz'] or add(round_model)!=r['model_sha256']:raise ValueError('A training round model or dataset prefix changed')
                timeline.append({'iteration':r['iteration'],'stage':'mlpool' if r['iteration']<=epochs else 'generation','number':r['iteration'] if r['iteration']<=epochs else r['iteration']-epochs,'added_frames':total-count,'total_frames':total,'dataset_sha256':h.hexdigest(),'model_sha256':r['model_sha256']});count=total
        if count!=final:raise ValueError('Final NEP label count differs from its training round')
    return {**({'timeline':timeline} if timeline else {}),'rounds':expected,'stage':stage,'trainer_sha256':wanted,'model':model.relative_to(directory).as_posix(),
            'model_sha256':model_sha,'labeled_frames':final,'independent_test_set':False,'artifacts':artifacts}


def stage_initial_labels(root,stage):
    """Stage both native seed files without changing mode bits on frozen inputs or copies.

    The pinned plugin uses shutil.copy (including chmod) inside a bare except. A
    confined allocation can copy bytes but denies chmod, skipping the test copy.
    Match its intended fresh-run bytes explicitly, never overwrite existing work.
    """
    import shutil
    source=root/'inputFold'/stage/'train.xyz';expected=digest(source)
    work=root/'mlFold'/stage;work.mkdir(parents=True,exist_ok=True)
    if work.resolve(strict=True)!=work:raise ValueError('The native training directory is redirected')
    for name in ('train.xyz','test.xyz'):
        destination=work/name
        with source.open('rb') as src,destination.open('xb') as out:shutil.copyfileobj(src,out)
        if digest(destination)!=expected:raise ValueError('Training seed bytes differ from the bound initial dataset')


def main(*,save_models=False):
    root=Path.cwd();program=Path(os.environ['AIMATTERLAB_NEP_EXECUTABLE']);expected=os.environ['AIMATTERLAB_NEP_SHA256']
    if not os.environ.get('CUDA_VISIBLE_DEVICES') or digest(program)!=expected:
        raise ValueError('An explicitly allocated GPU and verified NEP executable are required')
    import yaml
    config=yaml.safe_load((root/'config.yaml').read_bytes());settings=config['MLCalculator'];stage=settings['jobPrefix']
    if settings.get('calculator')!='nep' or settings.get('mode')!='serial' or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,63}',stage):raise ValueError('Select the native NEP training stage')
    from magus.calculators.nep import PyNEPCalculator
    original=PyNEPCalculator.__init__
    stage_initial_labels(root,stage)
    def bind(instance,**params):
        if params.get('jobPrefix')!=stage or params.get('mode')!='serial':raise ValueError('Unexpected native NEP calculator in this allocation')
        original(instance,**params)
        instance.J=AllocationTrainer(root,stage,program,expected,save_models=save_models);instance.wait_time=0
    # Scope the execution backend override to this dedicated interpreter, not the checkout or other jobs.
    PyNEPCalculator.__init__=bind
    try:
        from magus.entrypoints.main import main as native
        native()
    finally:PyNEPCalculator.__init__=original


if __name__=='__main__':main()
