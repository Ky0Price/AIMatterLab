"""Resource-owned model/script catalog. Project YAML selects IDs; it never executes uploaded pickles."""
import hashlib
import json
import os
from pathlib import Path
import shutil
from contextlib import contextmanager

if __package__:
    from . import magus_native_plan as plan
else:
    import magus_native_plan as plan


def sha(path):
    h=hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda:f.read(1<<20),b''):h.update(chunk)
    return h.hexdigest()


def catalog(program,private=False):
    path=Path(str(program)+'.models.json')
    if path.resolve(strict=True)!=path or not path.is_file() or path.stat().st_size>1<<20:raise ValueError('Register a regular magus_runtime.models.json resource catalog')
    raw=path.read_bytes();doc=json.loads(raw)
    if doc.get('schema')!='aimatterlab-magus-native-models-v1' or not isinstance(doc.get('models'),dict) or len(doc['models'])>128:raise ValueError('Invalid native model catalog')
    public={};locations={}
    for key,row in doc['models'].items():
        if not plan.NAME.fullmatch(key) or not isinstance(row,dict) or set(row)!={'path','sha256','kind'} or row['kind'] not in ('file','directory','script') or not plan.HEX.fullmatch(str(row['sha256'])) or not Path(row['path']).is_absolute():raise ValueError('Catalog each trusted artifact with ID, kind, absolute path and SHA-256')
        public[key]={'sha256':row['sha256'],'kind':row['kind']};locations[key]=row
    observed={'manifest_sha256':hashlib.sha256(raw).hexdigest(),'models':public}
    return (observed,locations) if private else observed


def tree(path,kind):
    if path.resolve(strict=True)!=path:raise ValueError('Linked native model artifact')
    if kind!='directory':
        if not path.is_file() or not 0<path.stat().st_size<=2<<30:raise ValueError('Missing or oversized native model artifact')
        return sha(path)
    if not path.is_dir():raise ValueError('Native model directory is missing')
    h=hashlib.sha256();count=0
    for file in sorted(path.rglob('*')):
        if file.is_symlink():raise ValueError('Model directories contain regular files only')
        if file.is_dir():continue
        if file.resolve(strict=True)!=file or not file.is_file():raise ValueError('Model directories contain regular files only')
        name=file.relative_to(path).as_posix();h.update((name+'\0'+str(file.stat().st_size)+'\0'+sha(file)+'\n').encode());count+=1
    if not 0<count<=4096:raise ValueError('Model directory is empty or exceeds its file bound')
    return h.hexdigest()


def review(root,stages,programs):
    if __package__:from .magus_cpu_input import mapping
    else:from magus_cpu_input import mapping
    choices=mapping(root/'native-models.yaml',None);runtime=programs.get('magus_runtime');public={};locations={}
    if choices:
        if not runtime:raise ValueError('Register magus_runtime with its trusted model catalog before selecting serialized models')
        public,locations=catalog(runtime['path'],True)
        if public!=runtime.get('native_models'):raise ValueError('Resource model catalog changed since registration')
    prefixes={s['stage'] for s in stages};result=[]
    for stage,files in choices.items():
        if stage not in prefixes or not isinstance(files,dict):raise ValueError('Model selections must name an active jobPrefix')
        for dest,selection in files.items():
            if not isinstance(dest,str) or not plan.NAME.fullmatch(dest) or dest in ('.','..') or not isinstance(selection,dict) or set(selection)!={'model','sha256'}:raise ValueError('Select a catalog model and SHA-256 for each stage-local filename')
            row=locations.get(selection['model'])
            if not row or selection['sha256']!=row['sha256']:raise ValueError('Selected native model differs from the resource catalog')
            p=Path(row['path']);target=root/'inputFold'/stage/dest
            if p.is_relative_to(root) or target.exists() or tree(p,row['kind'])!=row['sha256']:raise ValueError('Native model artifact changed, overlaps inputs, or belongs to this run')
            result.append({'stage':stage,'destination':dest,'model':selection['model'],'sha256':row['sha256'],'kind':row['kind']})
    return {'catalog':public,'selections':result}


@contextmanager
def materialize(root,reviewed,programs):
    locations={}
    if reviewed['selections']:
        public,locations=catalog(programs['magus_runtime']['path'],True)
        if public!=reviewed['catalog']:raise ValueError('Resource catalog changed before native execution')
    created=[]
    try:
        for selection in reviewed['selections']:
            row=locations[selection['model']];src=Path(row['path']);dest=root/'inputFold'/selection['stage']/selection['destination'];dest.parent.mkdir(parents=True,exist_ok=True)
            if dest.exists() or tree(src,row['kind'])!=selection['sha256']:raise ValueError('Selected resource artifact changed before load')
            if row['kind']=='directory':shutil.copytree(src,dest)
            else:shutil.copyfile(src,dest)
            created.append((dest,row['kind']))
            if tree(dest,row['kind'])!=selection['sha256']:raise ValueError('Model copy differs from its registered bytes')
        import json
        previous=os.environ.get('AIMATTERLAB_NATIVE_TRUSTED')
        os.environ['AIMATTERLAB_NATIVE_TRUSTED']=json.dumps([str(path) for path,_ in created])
        protected={sha(file) for path,kind in created for file in (path.rglob('*') if kind=='directory' else (path,)) if file.is_file()}
        try:yield protected
        finally:
            if previous is None:os.environ.pop('AIMATTERLAB_NATIVE_TRUSTED',None)
            else:os.environ['AIMATTERLAB_NATIVE_TRUSTED']=previous
    finally:
        for path,kind in reversed(created):
            if path.parent.resolve()!=path.parent or not path.is_relative_to(root/'inputFold'):raise ValueError('Native model destination changed')
            if kind=='directory':shutil.rmtree(path)
            else:path.unlink(missing_ok=True)
