"""Invoke the pinned plugin's data-only method; do not construct its model or call its trainer."""
from contextlib import contextmanager
import hashlib
from importlib import metadata
import json
import os
from pathlib import Path
import random
import shutil
import sys
from types import SimpleNamespace

if __name__=='__main__' and not sys.flags.isolated:
    os.execv(sys.executable,[sys.executable,'-I','-B',str(Path(__file__).resolve()),*sys.argv[1:]])
sys.path.insert(0,str(Path(__file__).resolve().parent))
import magus_dataset_plan as plan
import magus_dataset_labels as labels
from magus_cpu_output import identity,publish


def put(path,value):publish(path,json.dumps(value,sort_keys=True,allow_nan=False).encode())


def inspect(root,plugin,previous):
    from magus_cpu_input import mapping
    from magus.calculators import _load_calculator
    from magus import utils
    if plugin not in plan.PLUGINS:raise ValueError('Unknown native dataset plugin')
    cls=_load_calculator(plugin);module=sys.modules[cls.__module__]
    if cls.__name__!=plan.PLUGINS[plugin]:raise ValueError('Unexpected native dataset plugin class')
    if plugin==plan.DP:
        import magus_dp_dataset as dp
        return dp.inspect(root,previous,cls,module)
    if module.split_dataset is not utils.split_dataset:raise ValueError('Dataset method or split factory differs from the reviewed MAGUS version')
    names={n for n,_ in plan.ports(previous).values()};inputs={n:identity(root/n,root)['sha256'] for n in sorted(names)}
    cfg=plan.controls(mapping(root/'dataset.yaml',None));frames,old=labels.inputs(root,previous)
    runtime={k:metadata.version(k) for k in ('ase','numpy','mace-torch' if plugin=='mace' else 'mattersim')}
    runtime.update(plugin_sha256=hashlib.sha256(Path(module.__file__).read_bytes()).hexdigest(),split_sha256=hashlib.sha256(Path(utils.__file__).read_bytes()).hexdigest(),python=sys.version.split()[0])
    checked={'plugin':plugin,'method':cls.__name__+'.updatedataset','previous':previous,'inputs':inputs,'controls':cfg,'runtime':runtime,'new_frames':len(frames),'previous_counts':{k:len(v) for k,v in old.items()}}
    return checked,(cls,module,frames,old)


@contextmanager
def data_io(folder,module,checked,frames):
    """Observe the real native shuffle/sample, and implement only its fixed file concatenations."""
    original_split=module.split_dataset;original_read=module.read;original_os=module.os;original_random=module.random
    seed=checked['controls']['seed'];state=random.getstate();random.seed(seed)
    parts=plan.PARTS;assignments={};samples={};active=None;previous_pool=None
    def split(clean,ratios):
        if assignments or len(clean)!=len(frames) or ratios!=checked['controls']['split_ratios']:raise ValueError('Unexpected native dataset split')
        index={id(a):i for i,a in enumerate(clean)}
        for a,b in zip(clean,frames):labels.compare(a,b)
        result=original_split(clean,ratios)
        assignments.update({k:[index[id(a)] for a in group] for k,group in zip(parts,result,strict=True)})
        if sorted(i for group in assignments.values() for i in group)!=list(range(len(frames))):raise ValueError('Native split lost or repeated an input frame')
        return result
    def read(path,index):
        nonlocal active,previous_pool
        if path not in ['all_'+k+'.xyz' for k in parts] or index!=':' or Path.cwd()!=folder:raise ValueError('Unexpected native dataset read')
        active=path[4:-4];previous_pool=original_read(path,':',format='extxyz') if Path(path).stat().st_size else []
        return previous_pool
    def sample(seq,k):
        if active not in parts or seq is not previous_pool or active in samples:raise ValueError('Unexpected source for native mixed sampling')
        selected=original_random.sample(seq,k);positions={id(a):i for i,a in enumerate(seq)};samples[active]=[positions[id(a)] for a in selected];return selected
    allowed={}
    for k in parts:
        for src,op,dest in [([f'new_{k}.xyz'],'>>',f'all_{k}.xyz'),([f'all_{k}.xyz'],'>',k+'.xyz'),([f'new_{k}.xyz'],'>',k+'.xyz'),([f'sample_prev_{k}.xyz',f'new_{k}.xyz'],'>',k+'.xyz')]:
            allowed['cat '+' '.join(src)+' '+op+' '+dest]=(src,op,dest)
    def system(command):
        if command not in allowed or Path.cwd()!=folder:raise ValueError('Unexpected dataset file operation')
        sources,op,dest=allowed[command];target=folder/dest
        if target.resolve()!=target or any((folder/s).resolve(strict=True)!=folder/s for s in sources):raise ValueError('Linked dataset path')
        total=sum((folder/s).stat().st_size for s in sources)+(target.stat().st_size if op=='>>' and target.exists() else 0)
        if total>32<<20:raise ValueError('Native dataset split exceeds 32 MiB')
        with target.open('ab' if op=='>>' else 'xb') as out:
            for name in sources:
                with (folder/name).open('rb') as src:shutil.copyfileobj(src,out)
        return 0
    module.split_dataset=split;module.read=read;module.random=SimpleNamespace(sample=sample)
    module.os=SimpleNamespace(path=os.path,chdir=os.chdir,getcwd=os.getcwd,system=system)
    try:yield assignments,samples
    finally:
        module.split_dataset=original_split;module.os=original_os;module.read=original_read;module.random=original_random;random.setstate(state)


def execute(root,checked,loaded):
    if checked['plugin']==plan.DP:
        import magus_dp_dataset as dp
        return dp.execute(root,checked,loaded)
    from ase.stress import voigt_6_to_full_3x3_stress
    cls,module,frames,old=loaded;cfg=checked['controls'];work=root/'dataset-work';work.mkdir(exist_ok=False)
    if checked['previous']:
        for k in plan.PARTS:shutil.copyfile(root/'previous'/('all_'+k+'.xyz'),work/('all_'+k+'.xyz'))
    # A full symmetric tensor is portable in extxyz; the labels helper checks Voigt order on readback.
    for a in frames:a.info['stress']=voigt_6_to_full_3x3_stress(a.info['stress'])
    context=SimpleNamespace(ml_dir=str(work),split_ratios=cfg['split_ratios'],train_mode=cfg['train_mode'],mix_ratio=cfg['mix_ratio'])
    before=Path.cwd()
    try:
        with data_io(work,module,checked,frames) as (assigned,samples):cls.updatedataset(context,frames)
    finally:os.chdir(before)
    mode=cfg['train_mode'];rows={};counts={};assets={}
    for k in plan.PARTS:
        new=[('labels.traj',i) for i in assigned[k]];base=[('previous/all_'+k+'.xyz',i) for i in range(len(old[k]))];all_rows=base+new
        # Upstream samples from all_ AFTER append, not just previous frames. For test it ignores the sample.
        if mode=='mix':
            n=round(len(new)*cfg['mix_ratio']);chosen=samples.get(k,list(range(len(all_rows))))
            if len(chosen)!=min(n,len(all_rows)) or len(set(chosen))!=len(chosen):raise ValueError('Unexpected mixed sample count')
            sampled=[all_rows[i] for i in chosen]
        else:sampled=[]
        used=all_rows if mode=='all' or mode=='mix' and k=='test' else new if mode=='new' else sampled+new
        groups={'new_'+k:new,'all_'+k:all_rows,k:used};counts[k]={'previous':len(base),'new':len(new),'cumulative':len(all_rows),'effective':len(used),'repeated_source_rows':len(used)-len(set(used))}
        for stem,expected in groups.items():
            path=work/(stem+'.xyz');actual=labels.extxyz(path)
            if len(actual)!=len(expected):raise ValueError('Native split size differs from recorded membership: '+stem)
            for a,(source,i) in zip(actual,expected):labels.compare(a,(frames if source=='labels.traj' else old[k])[i])
            if root.joinpath(path.name).exists():raise ValueError('Unexpected pre-existing split export')
            with path.open('rb') as f,(root/path.name).open('xb') as out:shutil.copyfileobj(f,out)
            rows[path.name]=expected;assets[path.name]=identity(root/path.name,root)
    if any(identity(root/n,root)['sha256']!=h for n,h in checked['inputs'].items()):raise ValueError('Dataset input changed during native update')
    put(root/plan.LINEAGE,{'inputs':checked['inputs'],'index_base':0,'files':rows});assets[plan.LINEAGE]=identity(root/plan.LINEAGE,root)
    q={**checked,'counts':counts,'outputs':assets,'reference_calculations':0,'model_fits':0}
    plan.verify_report(q,checked,assets,json.loads((root/plan.LINEAGE).read_bytes()));put(root/plan.REPORT,q);return q


def pinned_source(expected=None):
    import magus
    from source_git_identity import git_identity
    source=Path(magus.__file__).resolve().parents[1];manifest=source/'aimlab-tools/manifest.json'
    if expected is not None and Path(expected).resolve(strict=True)!=source:raise ValueError('The dataset plugin is not from the registered MAGUS source tree')
    g=git_identity(source)
    if g['dirty'] or g['commit']!=plan.COMMIT or manifest.resolve()!=manifest or hashlib.sha256(manifest.read_bytes()).hexdigest()!=plan.MANIFEST:raise ValueError('Use the clean reviewed MAGUS installation')


def main():
    task=sys.argv[1];root=Path.cwd();os.environ['CUDA_VISIBLE_DEVICES']=''
    if task=='inspect':
        req=json.load(sys.stdin);pinned_source(req['source']);checked,_=inspect(Path(req['directory']).resolve(),*plan.operation(req['parameters']));print(json.dumps({'status':'passed','dataset_update':checked,'scientific_status':'not_run'}));return
    if task not in ('local','queue') or len(sys.argv)!=(5 if task=='local' else 4) or sys.argv[2] not in plan.PLUGINS or sys.argv[3] not in ('fresh','append'):raise ValueError('Choose a native dataset operation')
    pinned_source(sys.argv[4] if task=='local' else None);plugin=sys.argv[2];previous=sys.argv[3]=='append'
    if task=='queue':
        ctrl=root.parent/'.studio/run.json'
        if ctrl.resolve(strict=True)!=ctrl or ctrl.stat().st_size>2<<20:raise ValueError('Invalid scheduler invocation record')
        r=json.loads(ctrl.read_bytes());b=r['bound_invocation'];v=b['version'];owner=b['owner'];entry=str(Path(__file__).resolve());recipe='magus-dataset-'+plugin+('-append' if previous else '')
        setup=r['engine']=='installation.check' and owner.get('kind')=='configuration' and owner.get('id') and 'activation_id' not in v and 'magus_dataset' not in v
        if not setup and (owner.get('kind')!='magus-job' or not owner.get('activation_id') or owner['activation_id']!=v.get('activation_id') or r['engine']!='private.'+recipe):raise ValueError('Use the selected plugin and operation in its authorized project')
        if r['resources']['gpus'] or b['argv']!=r['command'] or r['command'][1:]!=[entry,'queue',*plan.args(plugin,previous)] or v['tool_executable']!=entry:raise ValueError('Dataset preparation invocation differs from the project grant')
    checked,loaded=inspect(root,plugin,previous)
    if task=='queue' and (checked['inputs']!={s['name']:s['sha256'] for s in r['snapshots']} or not setup and checked['runtime']!=v.get('magus_dataset')):raise ValueError('The input bytes or dataset implementation changed since review')
    if task=='local' and checked!=json.loads(os.environ['AIMATTERLAB_DATASET_REVIEW']):raise ValueError('Dataset implementation, labels or split options changed since preflight')
    q=execute(root,checked,loaded)
    if task=='queue':put(root/'magus-receipt.json',{'function':'calculate','status':'passed','source_commit':plan.COMMIT,'native_exit_code':0,'method':q['method'],'output_validation':{'status':'passed','path':plan.REPORT,'artifacts':{plan.REPORT:identity(root/plan.REPORT,root),**q['outputs']}}})


if __name__=='__main__':main()
