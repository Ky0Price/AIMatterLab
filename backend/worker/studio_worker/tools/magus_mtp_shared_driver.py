"""Run the reviewed fitting, prediction, evaluation, selection or dataset-update action."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from types import SimpleNamespace

if __name__=='__main__' and not sys.flags.isolated:
    os.execv(sys.executable,[sys.executable,'-I','-B',str(Path(__file__).resolve()),*sys.argv[1:]])
sys.path.insert(0,str(Path(__file__).resolve().parent))
import magus_mtp_shared as shared


def digest(path):
    if path.resolve(strict=True)!=path or not path.is_file():raise ValueError('Missing or linked MTP resource')
    h=hashlib.sha256()
    with path.open('rb') as f:
        for b in iter(lambda:f.read(1024*1024),b''):h.update(b)
    return h.hexdigest()


def program(info):
    p=Path(info['path'])
    if digest(p)!=info['sha256'] or p.stat().st_size!=info['size'] or not os.access(p,os.X_OK):raise ValueError('The registered MLIP executable changed')
    return str(p)


def inspect(root,action):
    from magus_cpu_input import mapping
    from magus_cpu_output import inspect_trajectory
    from ase.io.trajectory import Trajectory
    plan=shared.config(mapping(root/'config.yaml',None),action)
    from magus_cpu_output import identity
    inputs={n:identity(root/n,root)['sha256'] for n,_ in shared.ports(action).values()}
    from ase.units import GPa
    updating=action in shared.UPDATES
    ntrain=shared.check_cfg(root/'shared-train.cfg',len(plan['symbols']),action in shared.FIT and not updating,plan['pressure_GPa']*GPa,labeled=updating)
    required=[shared.SELECTION[action]] if action in shared.SELECTION else shared.EVALUATIONS.get(action,shared.PREDICTIONS.get(action,()))
    if action in shared.SELECTION and not ntrain:raise ValueError('Select against a nonempty existing MLIP training dataset')
    models={level:shared.potential(root/'inputFold'/level/'pot.mtp',len(plan['symbols']),action not in shared.FIT and level in required) for level in shared.LEVELS}
    checked={'plan':plan,'inputs':inputs,'models':models,'dataset_frames':ntrain}
    if action in shared.TRAINING_ONLY:return checked
    n=inspect_trajectory(root/'structures.traj',root)
    with Trajectory(root/'structures.traj','r') as frames:
        if any(not a.pbc.all() or a.constraints or set(a.get_chemical_symbols())-set(plan['symbols']) for a in frames):raise ValueError('Use unconstrained three-dimensional periodic structures in the declared MLIP element order')
    if updating:
        from magus_mtp_dataset import review
        if review(root,ntrain)!=n:raise ValueError('The labeled trajectory changed during review')
    if action in shared.EVALUATIONS:
        from magus_mtp_dataset import labeled_frames
        if sum(1 for _ in labeled_frames(root/'structures.traj'))!=n:raise ValueError('Each frame needs stored energy, forces and stress for reference evaluation')
    return {**checked,'frames':n}


class NativeCalls:
    """Match the pinned native command exactly, then use argv with the registered binary, never a shell."""
    def __init__(self,root,plan,info,candidates=None):
        self.root,self.plan,self.info,self.candidates=root,plan,info,candidates
        self.trace=[];self.current=None

    def call(self,command,*,shell):
        level,operation=self.current or (None,None)
        if level not in shared.LEVELS or operation not in ('train','predict','select') or shell is not True:raise ValueError('Unexpected native MTP call')
        if operation=='select':
            from magus_mtp_selection import external_call
            row=external_call(command,self.root,self.plan,self.current,program(self.info),digest,self.candidates)
            self.trace.append(row);return 0
        p=self.plan;folder=self.root/'mlFold'/level
        if operation=='train':
            if p['action'] not in shared.FIT or Path.cwd()!=folder:raise ValueError('Fitting not authorized at this stage')
            opts=['train','pot.mtp','train.cfg','--trained-pot-name=pot.mtp',f"--max-iter={p['epochs']}",*['--'+k+'-weight='+str(w) for k,w in zip(('energy','force','stress'),p['weights'])],
                  '--scale-by-force='+str(p['scales'][shared.LEVELS.index(level)]),'--weighting=structures','--update-mindist','--ignore-weights='+str(level=='Robust')]
            cwd=folder;pot=cwd/'pot.mtp';data=cwd/'train.cfg'
        else:
            if level not in shared.PREDICTIONS[p['action']] or Path.cwd()!=self.root:raise ValueError('Single-point level differs from the reviewed operation')
            cwd=self.root/'calcFold'/level/'epoch00';pot=cwd/'pot.mtp';data=cwd/'to_scf.cfg'
            opts=['calc-efs',str(pot),str(data),str(cwd/'scf_out.cfg')]
            if (cwd/'scf_out.cfg').exists():raise ValueError('Refuse a stale MLIP prediction')
        if command.rstrip('\n')!='mpirun -n 1 mlp '+' '.join(opts):raise ValueError('Pinned MLIP arguments differ from the reviewed operation')
        row={'stage':level,'operation':operation,'input_model_sha256':digest(pot),'data_sha256':digest(data)}
        if operation=='predict' and self.trace and self.trace[-1]['operation']=='predict' and self.trace[-1]['data_sha256']!=row['data_sha256']:raise ValueError('Refuse to compare levels on different native CFG inputs')
        if operation=='train' and p['action'] in shared.TRAINING_ONLY and level=='Accurate':
            # Capture bytes after native reweighting, immediately before invoking MLIP.
            if data.stat().st_size>128<<20:raise ValueError('Rewritten Accurate training data exceeds the CFG export budget')
            dest=self.root/shared.ACCURATE_DATA
            with data.open('rb') as src,dest.open('xb') as out:shutil.copyfileobj(src,out)
            if digest(dest)!=row['data_sha256']:raise ValueError('Accurate training input changed before MLIP launch')
        code=subprocess.run([program(self.info),*opts],cwd=cwd,stdin=subprocess.DEVNULL,check=False).returncode
        if operation=='train' and p['action'] in shared.TRAINING_ONLY and digest(data)!=row['data_sha256']:raise ValueError('MLIP modified the training CFG')
        if code:raise RuntimeError(f'MLIP {operation} failed at {level}: exit {code}')
        if operation=='train':shared.potential(pot,len(p['symbols']),True)
        else:shared.check_cfg(cwd/'scf_out.cfg',len(p['symbols']),False,predicted=True)
        row['output_sha256']=digest(pot if operation=='train' else cwd/'scf_out.cfg');self.trace.append(row);return 0


def execute(root,action,checked,info):
    from magus_mtp_comparison import summarize
    import magus.calculators.mtp as mtp
    import magus.entrypoints.calculate as entry
    from magus.entrypoints.main import main as native
    from magus.calculators.lj import LJCalculator
    from ase.io.trajectory import Trajectory
    from magus_cpu_output import identity
    plan=checked['plan'];calls=NativeCalls(root,plan,info,checked.get('frames'));program(info);selection=None
    # The constructor needs a reference calculator and a train.cfg at each level. Only the shared source is imported from the project.
    ref=root/'inputFold/Reference';ref.mkdir();(ref/'lj.yaml').write_text('{}\n')
    for level in shared.LEVELS:
        folder=root/'inputFold'/level
        with (root/'shared-train.cfg').open('rb') as src,(folder/'train.cfg').open('xb') as dst:shutil.copyfileobj(src,dst)
        # Native scf_ copies mlip.ini to pot.mtp then immediately replaces it with the fitted potential.
        if action in shared.PREDICTIONS:
            with (folder/'mlip.ini').open('x') as f:f.write('# Unused by native calc-efs\n')
    if (root/'mlFold').exists() or (root/'calcFold').exists():raise ValueError('A new shared MTP job needs a fresh working directory')
    base=entry.magusParameters;original_train=mtp.MTPSelectCalculator.train;original_scf=mtp.MTPSelectCalculator.scf_
    original_module,original_files=mtp.subprocess,mtp.shutil;copies=[]
    evaluation=None;dataset_update=None;training_sha=checked['inputs']['shared-train.cfg']
    def copy(src,dst):
        a,b=Path(src).resolve(strict=True),Path(dst).absolute()
        if not a.is_relative_to(root) or b.resolve()!=b or not any(b.is_relative_to(root/d) for d in ('mlFold','calcFold')):raise ValueError('MTP work copies must stay in the job')
        # Copy data, not 0444 project snapshot permissions, to writable native work files.
        if a==root/'mlFold/Robust/train.cfg' and b==root/'mlFold/Accurate/train.cfg':
            if action not in shared.FIT or digest(a)!=training_sha:raise ValueError('Unexpected shared training dataset')
            shutil.copyfile(a,b);copies.append({'from':'Robust','to':'Accurate','sha256':digest(b)});return str(b)
        return shutil.copyfile(a,b)
    def no_reference(*args,**kwargs):raise ValueError('The reference calculator cannot substitute for a missing MTP')
    def train(self,*args,**kw):
        level=self.job_prefix
        if level=='Robust' and digest(root/'mlFold/Robust/train.cfg')!=training_sha:
            raise ValueError('Robust fitting requires the reviewed original or appended dataset')
        if level=='Accurate':
            source=digest(root/'mlFold/Robust/train.cfg');dest=digest(root/'mlFold/Accurate/train.cfg')
            if source!=dest or source!=training_sha:raise ValueError('Native connector did not pass the reviewed training data to the accurate stage')
            if not copies or copies[-1]['sha256']!=dest:raise ValueError('Missing native training-set copy event')
        calls.current=(level,'train')
        try:return original_train(self,*args,**kw)
        finally:calls.current=None
    def scf(self,frames):
        cleaned=[]
        for i,a in enumerate(frames):
            b=a.copy();b.calc=None
            if len(shared.PREDICTIONS[action])==2:b.info['identification']=i
            for k in ('forces','energy','energies','stress','enthalpy'):b.info.pop(k,None)
            cleaned.append(b)
        calls.current=(self.job_prefix,'predict')
        try:return original_scf(self,cleaned)
        finally:calls.current=None
    class Parameters(base):
        @property
        def MainCalculator(self):
            if not getattr(self,'building_mtp',False):raise ValueError('MAGUS attempted to fall back to Reference instead of the requested MTP') from getattr(self,'mtp_error',None)
            return super().MainCalculator
        @property
        def MLCalculator(self):
            try:
                self.building_mtp=True;calc=super().MLCalculator;self.building_mtp=False
                if not isinstance(calc,mtp.TwoShareMTPCalculator):raise ValueError('Expected the pinned share-trainset connector')
                if action in shared.UPDATES or action in shared.EVALUATIONS or action in shared.TRAINING_ONLY:return calc  # The selected method is invoked explicitly below.
                if action in shared.FIT:calc.train()
                if action in shared.SELECTION:return calc
                levels=shared.PREDICTIONS[action]
                if levels!=['Accurate']:
                    native_level=calc.scf_
                    def selected(frames):
                        for level in levels:
                            result=native_level(frames,level=level.lower())
                            if len(result)!=checked['frames']:raise ValueError('A native MTP level did not return every frame')
                            if level!=levels[-1]:
                                path=root/'robust-predictions.traj'
                                if path.exists() or path.is_symlink():raise ValueError('Refuse a stale paired prediction')
                                with Trajectory(path,'w') as out:
                                    for atoms in result:out.write(atoms)
                        return result
                    calc.scf_=selected
                return calc
            except Exception as exc:self.mtp_error=exc;raise
            finally:self.building_mtp=False
    try:
        entry.magusParameters=Parameters;mtp.subprocess=SimpleNamespace(call=calls.call);mtp.shutil=SimpleNamespace(copy=copy)
        mtp.MTPSelectCalculator.train=train;mtp.MTPSelectCalculator.scf_=scf;LJCalculator.scf_=no_reference
        if action in shared.TRAINING_ONLY:
            Parameters('config.yaml').MLCalculator.train()
        elif action in shared.UPDATES:
            from magus_mtp_dataset import append
            connector=Parameters('config.yaml').MLCalculator
            dataset_update=append(root,connector,checked);training_sha=dataset_update['merged_sha256']
            if action in shared.FIT:connector.train()
        elif action in shared.EVALUATIONS:
            evaluation=shared.evaluation.evaluate(root,Parameters('config.yaml').MLCalculator,checked,calls,program,digest)
        elif action in shared.SELECTION:
            from magus_mtp_selection import select
            selection=select(root,Parameters('config.yaml').MLCalculator,checked,calls)
        else:
            sys.argv=['magus',*shared.ARGV];native()
    finally:
        os.chdir(root);entry.magusParameters=base;mtp.subprocess=original_module;mtp.shutil=original_files
        mtp.MTPSelectCalculator.train=original_train;mtp.MTPSelectCalculator.scf_=original_scf;del LJCalculator.scf_
    for i,level in enumerate(shared.LEVELS if action in shared.FIT else ()):
        src=root/'mlFold'/level/'pot.mtp';dst=root/('fitted-'+level.lower()+'.mtp')
        with src.open('rb') as a,dst.open('xb') as b:shutil.copyfileobj(a,b)
        if digest(dst)!=calls.trace[i]['output_sha256'] or calls.trace[i]['input_model_sha256']!=checked['inputs'][f'inputFold/{level}/pot.mtp']:raise ValueError('Fitted potential differs from the reviewed operation')
    program(info);assets={n:identity(root/n,root) for n in shared.artifacts(action) if n!=shared.REPORT}
    if action in shared.TRAINING_ONLY:
        accurate_sha=assets[shared.ACCURATE_DATA]['sha256']
        if shared.check_cfg(root/shared.ACCURATE_DATA,len(plan['symbols']),False,labeled=True)!=checked['dataset_frames']:raise ValueError('Accurate training input lost labeled frames')
        result={'fit_report':shared.fit_report(plan,training_sha,accurate_sha)}
    elif evaluation is not None:result={'evaluation':evaluation}
    elif dataset_update is not None:result={'dataset_update':dataset_update}
    elif selection is not None:result={'selection':selection}
    else:
        rows,comparison=summarize(root,shared.PREDICTIONS[action],checked['inputs']['structures.traj'],assets,plan['pressure_GPa'])
        if len(rows)!=checked['frames']:raise ValueError('Prediction frame count changed')
        result={'predictions':rows,**({'comparison':comparison} if comparison else {})}
    if any(digest(root/n)!=h for n,h in checked['inputs'].items()):raise ValueError('Frozen MTP inputs changed')
    report={**checked,'program':info,'calls':calls.trace,'shared_copies':copies,'outputs':assets,**result}
    shared.check_trace(action,checked,report)
    with (root/shared.REPORT).open('x') as f:json.dump(report,f,sort_keys=True,allow_nan=False)
    return report


def main():
    action=sys.argv[1]
    if action=='inspect':
        req=json.load(sys.stdin);print(json.dumps({'status':'passed','mtp_shared':inspect(Path(req['directory']).resolve(),req['action']),'scientific_status':'not_run'}));return
    if action not in ('local','queue') or sys.argv[2:] not in ([v] for v in shared.ACTIONS):raise ValueError('Use the reviewed MTP action')
    mode=sys.argv[2];root=Path.cwd();checked=inspect(root,mode)
    if action=='queue':
        import magus
        from source_git_identity import git_identity
        src=Path(magus.__file__).resolve().parents[1];state=git_identity(src)
        if state['dirty'] or state['commit']!=shared.COMMIT or digest(src/'aimlab-tools/manifest.json')!=shared.MANIFEST:raise ValueError('Unexpected MAGUS source or declaration')
        ctrl=root.parent/'.studio/run.json'
        if ctrl.resolve(strict=True)!=ctrl or ctrl.stat().st_size>2<<20:raise ValueError('Invalid queue invocation')
        r=json.loads(ctrl.read_bytes());bound=r['bound_invocation'];v=bound['version'];entry=str(Path(__file__).resolve());info=v['magus_programs']['mlp']
        owner=bound['owner'];configuring=owner.get('kind')=='configuration' and 'activation_id' not in v
        authorized=(owner.get('kind')=='magus-job' and owner.get('activation_id') and owner['activation_id']==v.get('activation_id') and r['engine']=='private.magus-mtp-shared-'+mode)
        if not (configuring or authorized):raise ValueError('Use the selected shared MTP action in its authorized project')
        if (r['resources']['gpus'] or v['tool_executable']!=entry or bound['argv']!=r['command'] or r['command'][1:]!=[entry,'queue',mode] or checked['inputs']!={s['name']:s['sha256'] for s in r['snapshots']} or not any(v['resolved_files'].get(k)==info['path'] and h==info['sha256'] for k,h in v['files'].items())):raise ValueError('MTP queue binding changed')
    else:info=json.loads(os.environ['AIMATTERLAB_MAGUS_PROGRAMS'])['mlp']
    report=execute(root,mode,checked,info)
    if action=='queue':
        from magus_frames import write_frames
        from magus_cpu_output import identity
        assets={**report['outputs'],shared.REPORT:identity(root/shared.REPORT,root)}
        count=None
        if mode in shared.TRAINING_ONLY:
            origin={'connector_method':'TwoShareMTPCalculator.train','operation':mode};path=shared.REPORT
        elif mode in shared.EVALUATIONS:
            origin={'connector_method':'TwoShareMTPCalculator.get_loss','operation':mode};path=shared.evaluation.REFERENCE;count=report['evaluation']['frames']
        elif mode in shared.UPDATES:
            origin={'connector_method':'TwoShareMTPCalculator.updatedataset','operation':mode};path=shared.MERGED;count=report['dataset_update']['total_frames']
        elif mode in shared.SELECTION:
            origin={'connector_method':'TwoShareMTPCalculator.select','operation':mode};path=shared.SELECTION_ARCHIVE;count=report['selection']['selected_count']
        else:
            path='out.traj';count=report['frames'];view=write_frames(root,path,assets[path]['sha256'],count);assets[view.name]=identity(view,root);origin={'argv':shared.ARGV}
        receipt={'function':'calculate','status':'passed','source_commit':shared.COMMIT,'native_exit_code':0,**origin,'output_validation':{'path':path,**({'frames':count} if count is not None else {'training_samples':report['dataset_frames']}),'artifacts':assets}}
        with (root/'magus-receipt.json').open('x') as f:json.dump(receipt,f,sort_keys=True,allow_nan=False)

if __name__=='__main__':main()
