"""Native fresh fits in a worker-owned directory. No project commands or uploaded model objects."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from types import FunctionType, SimpleNamespace

if __name__=='__main__' and not sys.flags.isolated:
    os.execv(sys.executable,[sys.executable,'-I','-B',str(Path(__file__).resolve()),*sys.argv[1:]])
sys.path.insert(0,str(Path(__file__).resolve().parent))
import magus_fit_plan as plan
import magus_dataset_plan as ds
from magus_cpu_output import identity,publish


def put(path,obj):publish(path,json.dumps(obj,sort_keys=True,allow_nan=False).encode())


def source(expected=None):
    import magus
    from source_git_identity import git_identity
    src=Path(magus.__file__).resolve().parents[1];g=git_identity(src);decl=src/'aimlab-tools/manifest.json'
    if g['dirty'] or g['commit']!=ds.COMMIT or decl.resolve()!=decl or hashlib.sha256(decl.read_bytes()).hexdigest()!=ds.MANIFEST or expected and src!=Path(expected).resolve(strict=True):raise ValueError('Use the registered clean MAGUS release')


def inspect(root,plugin,device,program):
    from magus_cpu_input import mapping
    from magus_dataset_labels import trajectory,extxyz
    from importlib.metadata import version
    from ase.data import atomic_numbers
    c=plan.controls(plugin,mapping(root/'fit.yaml',None));key=plan.PROGRAM[plugin];p=Path(program['path'])
    if not p.is_absolute() or p.resolve(strict=True)!=p or not os.access(p,os.X_OK) or identity(p,p.parent)!={k:program[k] for k in ('size','sha256')}:raise ValueError('Registered trainer changed: '+key)
    with p.open('rb') as f:
        if f.readline(4096).rstrip()!=b'#!'+os.fsencode(sys.executable):raise ValueError('Select the trainer from the same registered Python environment')
    inputs={n:identity(root/n,root)['sha256'] for n,_ in plan.ports(plugin).values()};types=c['type_map']
    if any(s not in atomic_numbers or s=='X' for s in types):raise ValueError('Use chemical element symbols for the training types')
    batches={'train':trajectory(root,'labels.traj')} if plugin==ds.DP else {k:extxyz(root/(k+'.xyz')) for k in ('train','valid')}
    if any(not fs for fs in batches.values()) or any(set(a.get_chemical_symbols())-set(types) for fs in batches.values() for a in fs) or {s for a in batches['train'] for s in a.get_chemical_symbols()}!=set(types):raise ValueError('Bind nonempty splits with labeled training examples for each declared element')
    deps=('deepmd-kit','dpdata') if plugin==ds.DP else ('mace-torch','torch');runtime={k:version(k) for k in ('ase','numpy',*deps)}
    if plugin==ds.DP:plan.dp_backend(runtime['deepmd-kit'])
    if plugin=='mace' and c['batch_size']>len(batches['train']):raise ValueError('For MACE, choose batch_size at most the number of training frames')
    return {'plugin':plugin,'device':device,'config':c,'method':plan.METHOD[plugin],'program':{k:program[k] for k in ('path','size','sha256')},'runtime':runtime,'inputs':inputs,'frames':{k:len(v) for k,v in batches.items()}},batches


def dp_fit(work,q,batches,launch):
    from magus.calculators import dpmd as mod
    from magus_dp_dataset import native_data,readback
    from deepmd.infer import DeepPot
    import dpdata
    import tensorflow as tf
    cuda=q['device']=='cuda';visible=tf.config.get_visible_devices('GPU')
    if len(visible)!=int(cuda):raise ValueError('TensorFlow does not see the selected CPU or single-GPU allocation; no training was started')
    c=q['config'];types=c['type_map'];frames=batches['train'];cls=mod.OTFDPCalculator
    with native_data(mod,dpdata,types) as data:
        ctx=SimpleNamespace(ml_dir=str(work),trainset=[],dpdata=data,mode='serial',n_epoch=c['steps'],model_file_name='graph.pb');cls.updatedataset(ctx,frames)
    systems,_,_=readback(work,{'controls':{'type_map':types}},[],frames)
    desc={'type':'se_e2_a','sel':'auto','rcut':c['cutoff_A'],'rcut_smth':min(.5,c['cutoff_A']/2),'neuron':[25,50,100],'axis_neuron':16,'seed':c['seed']}
    card={'model':{'type_map':types,'descriptor':desc,'fitting_net':{'neuron':[120,120,120],'seed':c['seed']}},'learning_rate':{'type':'exp','start_lr':.001,'stop_lr':1e-8,'decay_steps':max(1,min(5000,c['steps']//10))},'loss':{'type':'ener','start_pref_e':.02,'limit_pref_e':1.,'start_pref_f':1000.,'limit_pref_f':1.,'start_pref_v':.02,'limit_pref_v':1.},'training':{'training_data':{'systems':['data/'+s for s in sorted(systems)],'batch_size':c['batch_size']},'numb_steps':c['steps'],'seed':c['seed'],'save_freq':min(c['steps'],1000)}}
    put(work/'input.json',card);commands={'dp train input.json':['train','input.json'],'dp freeze -o graph.pb':['freeze','-o','graph.pb']};calls=[]
    def dispatch(text):
        if len(calls)>=2 or text!=list(commands)[len(calls)] or Path.cwd()!=work:raise ValueError('Unexpected upstream DeePMD training command')
        launch([*plan.dp_backend(q['runtime']['deepmd-kit']),*commands[text]]);calls.append(text);return 0
    # Only replace os.system in this native method; upstream otherwise ignores trainer failures.
    proc=SimpleNamespace(getcwd=os.getcwd,chdir=os.chdir,path=os.path,system=dispatch)
    native=FunctionType(cls.train.__code__,{**cls.train.__globals__,'os':proc},cls.train.__name__,cls.train.__defaults__);native(ctx)
    if calls!=list(commands) or list(DeepPot(str(work/'graph.pb')).get_type_map())!=types:raise ValueError('Frozen graph cannot be loaded with the trained element mapping')
    return {'commands':calls,'training_systems':len(systems),'reloaded_models':['graph.pb']}


def mace_fit(work,q,batches,launch):
    import yaml
    import torch
    from magus.calculators import mace as mod
    from ase.io import write
    from magus_dataset_labels import values
    c=q['config'];seed=c['seed'];device=q['device'];calls=[]
    # Use explicit label keys. Modern ASE moves energy/forces/stress into SinglePointCalculator on extxyz read.
    for k,frames in batches.items():
        cleaned=[]
        from ase.stress import voigt_6_to_full_3x3_stress
        for a in frames:
            _,_,e,f,s=values(a);b=a.copy();b.calc=None;b.info={'REF_energy':float(e),'REF_stress':voigt_6_to_full_3x3_stress(s)};b.arrays['REF_forces']=f.copy();cleaned.append(b)
        write(work/(k+'.xyz'),cleaned,format='extxyz',write_results=False)
    card={'name':'mace_fit','model':'MACE','E0s':'average','train_file':'train.xyz','valid_file':'valid.xyz','energy_key':'REF_energy','forces_key':'REF_forces','stress_key':'REF_stress','seed':seed,'device':device,'loss':'stress','r_max':c['cutoff_A'],'batch_size':c['batch_size'],'valid_batch_size':min(c['batch_size'],len(batches['valid'])),'max_num_epochs':c['epochs'],'energy_weight':1.,'forces_weight':1.,'stress_weight':1.}
    (work/'mace_train.yaml').write_text(yaml.safe_dump(card,sort_keys=True));
    class Allocation:
        def sub(self,text,**_):
            if calls or text.strip()!='mace_run_train --config mace_train.yaml' or Path.cwd()!=work:raise ValueError('Unexpected native MACE training request')
            launch(['--config','mace_train.yaml']);calls.append(text.strip())
        def wait_jobs_done(self,_):pass  # sub already waited for the allocation-local subprocess.
        def clear(self):pass
    ctx=SimpleNamespace(ml_dir=str(work),mace_runner='',J=Allocation(),wait_time=0,device=device)
    original=mod.MACEAseCalculator;loaded=[]
    def reload(*,model_paths,device):
        if Path(model_paths)!=work/'mace_pot.model' or device!=q['device']:raise ValueError('Unexpected MACE reload path or device')
        model=original(model_paths=model_paths,device=device);loaded.append('mace_pot.model');return model
    def checkpoint(pattern):
        if pattern!=str(work/'checkpoints/mace_fit*model'):raise ValueError('Unexpected native MACE checkpoint pattern')
        matches=sorted((work/'checkpoints').glob('mace_fit*model'))
        if len(matches)!=1 or matches[0].resolve(strict=True)!=matches[0]:raise ValueError('Expected one unambiguous descriptor checkpoint')
        return [str(matches[0])]
    if device=='cuda' and not (torch.cuda.is_available() and torch.cuda.device_count()==1):raise ValueError('One visible CUDA device is required by this MACE fit')
    method=mod.MACECalculator.train;native=FunctionType(method.__code__,{**method.__globals__,'glob':SimpleNamespace(glob=checkpoint),'MACEAseCalculator':reload},method.__name__,method.__defaults__);native(ctx)
    if len(calls)!=1 or len(loaded)!=2:raise ValueError('MACE training or native reload did not finish')
    return {'commands':calls,'reloaded_models':loaded}


def execute(root,q,batches):
    plugin=q['plugin'];work=root/'fit-work';work.mkdir();program=q['program'];exe=Path(program['path']);before=Path.cwd();calls=[]
    with (root/'trainer.log').open('xb') as log:
        def launch(args):
            if identity(exe,exe.parent)!={k:program[k] for k in ('sha256','size')}:raise ValueError('Trainer changed since review')
            cmd=[str(exe),*args];log.write(('$ '+ ' '.join([plan.PROGRAM[plugin],*args])+'\n').encode());log.flush()
            try:subprocess.run(cmd,cwd=work,check=True,stdin=subprocess.DEVNULL,stdout=log,stderr=subprocess.STDOUT)
            except subprocess.CalledProcessError as exc:
                with (root/'trainer.log').open('rb') as f:
                    f.seek(max(0,os.fstat(f.fileno()).st_size-2048));tail=f.read().decode('utf-8','replace')
                raise ValueError(f'{plan.PROGRAM[plugin]} exited with code {exc.returncode}. See trainer.log:\n'+tail) from exc
            calls.append(args)
        try:detail=(dp_fit if plugin==ds.DP else mace_fit)(work,q,batches,launch)
        finally:os.chdir(before)
    if not calls or any(identity(root/n,root)['sha256']!=h for n,h in q['inputs'].items()):raise ValueError('Training inputs changed or no trainer ran')
    outputs={}
    for n in plan.outputs(plugin):
        if n=='trainer.log':outputs[n]=identity(root/n,root);continue
        src=work/n;meta=identity(src,work)
        if not meta['size']:raise ValueError('Missing expected trainer output: '+n)
        with src.open('rb') as f,(root/n).open('xb') as dest:shutil.copyfileobj(f,dest)
        outputs[n]=identity(root/n,root)
        if outputs[n]!=meta:raise ValueError('Training output changed during collection')
    report={**q,**detail,'argv':calls,'outputs':outputs};plan.verify(report,q,outputs);put(root/plan.REPORT,report);return report


def main():
    action=sys.argv[1];root=Path.cwd()
    if action=='inspect':
        req=json.load(sys.stdin);source(req['source']);plugin,device=plan.operation(req['parameters']);program=json.loads(os.environ['AIMATTERLAB_MAGUS_PROGRAMS'])[plan.PROGRAM[plugin]]
        q,_=inspect(Path(req['directory']).resolve(),plugin,device,program);print(json.dumps({'status':'passed','potential_fit':q,'scientific_status':'not_run'}));return
    plugin,device=sys.argv[2:4];recipe='magus-fit-'+plugin+'-'+device
    if recipe not in plan.RECIPES or action not in ('local','queue'):raise ValueError('Unknown native fit operation')
    source(sys.argv[4] if action=='local' else None);mask=os.environ.get('CUDA_VISIBLE_DEVICES','')
    if device=='cuda' and not(mask.isascii() and mask.isdecimal()) or device=='cpu' and mask:raise ValueError('Training allocation differs from the selected device')
    os.environ['CUDA_VISIBLE_DEVICES']=mask
    if action=='local':program=json.loads(os.environ['AIMATTERLAB_MAGUS_PROGRAMS'])[plan.PROGRAM[plugin]]
    else:
        ctrl=root.parent/'.studio/run.json'
        if ctrl.resolve(strict=True)!=ctrl or ctrl.stat().st_size>2<<20:raise ValueError('Invalid scheduler invocation record')
        r=json.loads(ctrl.read_bytes());b=r['bound_invocation'];v=b['version'];owner=b['owner'];entry=str(Path(__file__).resolve());key=plan.PROGRAM[plugin];program=v['magus_programs'][key]
        setup=r['engine']=='installation.check' and owner.get('kind')=='configuration' and owner.get('id') and 'activation_id' not in v
        job=r['engine']=='private.'+recipe and owner.get('kind')=='magus-job' and owner.get('activation_id') and owner['activation_id']==v.get('activation_id')
        if not (setup or job) or r['resources']['gpus']!=int(device=='cuda') or v['tool_executable']!=entry or b['argv']!=r['command'] or r['command'][1:]!=[entry,'queue',plugin,device] or not any(v['resolved_files'].get(k)==program['path'] and h==program['sha256'] for k,h in v['files'].items()):raise ValueError('Native fit differs from the authorized project, trainer or device')
    q,batches=inspect(root,plugin,device,program)
    if action=='local' and q!=json.loads(os.environ['AIMATTERLAB_FIT_REVIEW']) or action=='queue' and (q['inputs']!={s['name']:s['sha256'] for s in r['snapshots']} or job and q['runtime']!=v.get('magus_fit_runtime')):raise ValueError('Native fit inputs or training environment differ from review')
    report=execute(root,q,batches)
    if action=='queue':put(root/'magus-receipt.json',{'status':'passed','source_commit':ds.COMMIT,'function':'calculate','method':q['method'],'native_exit_code':0,'output_validation':{'path':plan.REPORT,'artifacts':{plan.REPORT:identity(root/plan.REPORT,root),**report['outputs']}}})


if __name__=='__main__':main()
