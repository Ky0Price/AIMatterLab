"""Compute-node dispatch into the same MAGUS fixed-model drivers used by local projects."""
import hashlib
import importlib
import json
import os
from pathlib import Path
import sys

if __name__=='__main__' and not sys.flags.isolated:
    os.execv(sys.executable,[sys.executable,'-I','-B',str(Path(__file__).resolve()),*sys.argv[1:]])
sys.path.insert(0,str(Path(__file__).resolve().parent))
import magus_fixed_models as fixed


def execute(root,plan,run):
    from magus_cpu_input import mapping
    from magus_cpu_output import identity,inspect_trajectory,publish
    from magus_frames import write_frames
    name,device,mode=plan;driver,extras=fixed.local_driver(plan)
    cfg=mapping(root/'config.yaml',{'symbols','formula','MainCalculator'})
    c=cfg.get('MainCalculator');allowed={'calculator','jobPrefix','mode','pressure'}|({'eps','maxMove','maxStep','relaxLattice'} if mode=='relax' else set())
    if not isinstance(c,dict) or set(c)-allowed or c.get('calculator')!=name or c.get('mode')!='serial':raise ValueError('Use the selected single serial native potential and its optimizer controls')
    names={f['name']:f['sha256'] for f in run['snapshots']};io=fixed.files(plan,c.get('jobPrefix'))
    if set(names)!={n for n,_ in io.values()} or any(identity(root/n,root)['sha256']!=h for n,h in names.items()):raise ValueError('Model stage or project inputs differ from the frozen job')
    count=inspect_trajectory(root/'structures.traj',root);params={'mode':mode}
    from math import isfinite
    p=c.get('pressure',0)
    if type(p) not in (int,float) or not isfinite(p):raise ValueError('Use finite pressure in GPa')
    # Check the frozen inputs before importing a potential or permitting its native constructor to run.
    if device=='cpu':os.environ['CUDA_VISIBLE_DEVICES']=''
    else:
        visible=os.environ.get('CUDA_VISIBLE_DEVICES','')
        if not visible.isascii() or not visible.isdecimal():raise ValueError('Select one scheduler-assigned GPU with a numeric CUDA mask')
    os.environ.pop('TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD',None);os.environ['TORCH_FORCE_WEIGHTS_ONLY_LOAD']='1'
    model=importlib.import_module('magus_chgnet' if name=='chgnet' else 'magus_mattersim')
    actual=fixed.binding(plan,model.runtime());fixed.check_run(run,plan,actual,str(Path(__file__).resolve()))
    op=importlib.import_module(driver[:-3]);argv=['calculate','structures.traj','-i','config.yaml','--mode',mode]
    if name=='chgnet':params['chgnet_device']=device;model.inputs(root,cfg,params)
    else:
        model.inputs(root,c['jobPrefix'])
        if mode=='relax':op.settings(c)
    sys.argv=['magus',*argv];op.main(*extras)
    q=op.observe(root,cfg,params,**({'archive':fixed.history_name(plan)} if mode=='relax' else {}));out=identity(root/'out.traj',root)
    if inspect_trajectory(root/'out.traj',root,calculated=True)!=count or len(q['frames'])!=count:raise ValueError('Missing calculated model frames')
    fixed.validate_result(plan,q,names,actual,out['sha256'])
    if any(identity(root/n,root)['sha256']!=h for n,h in names.items()):raise ValueError('A project input changed during the model calculation')
    publish(root/fixed.RUNTIME,json.dumps(actual,sort_keys=True,allow_nan=False).encode());write_frames(root,'out.traj',out['sha256'],count)
    artifacts={n:identity(root/n,root) for n in fixed.outputs(plan) if n!='magus-receipt.json'}
    if mode=='relax':
        archive=fixed.history_name(plan)
        if q.get('history_archive')!={'name':archive,**artifacts[archive]}:raise ValueError('Optimization archive changed after report creation')
    receipt={'function':'calculate','argv':argv,'source_commit':fixed.COMMIT,'native_exit_code':0,'status':'passed','output_validation':{'path':'out.traj','frames':count,'artifacts':artifacts}}
    publish(root/'magus-receipt.json',json.dumps(receipt,sort_keys=True,allow_nan=False).encode())


def main():
    import magus
    from source_git_identity import git_identity
    plan=tuple(sys.argv[1:]);fixed.local_driver(plan)
    source=Path(magus.__file__).resolve().parents[1];manifest=source/'aimlab-tools/manifest.json';git=git_identity(source)
    if git['dirty'] or git['commit']!=fixed.COMMIT or manifest.resolve()!=manifest or hashlib.sha256(manifest.read_bytes()).hexdigest()!=fixed.MANIFEST:raise ValueError('Select the reviewed clean MAGUS checkout')
    root=Path.cwd();ctrl=root.parent/'.studio/run.json'
    if ctrl.resolve(strict=True)!=ctrl or ctrl.stat().st_size>2<<20:raise ValueError('Invalid scheduler invocation record')
    execute(root,plan,json.loads(ctrl.read_bytes()))


if __name__=='__main__':main()
