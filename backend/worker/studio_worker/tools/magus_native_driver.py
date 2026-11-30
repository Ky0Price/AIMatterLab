"""Execute all native MAGUS calculator names through one project-owned workflow contract."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import zipfile

if __name__=='__main__' and not sys.flags.isolated:
    os.execv(sys.executable,[sys.executable,'-I','-B',str(Path(__file__).resolve()),*sys.argv[1:]])
sys.path.insert(0,str(Path(__file__).resolve().parent))
import magus_native_plan as plan
from magus_cpu_output import identity,publish,inspect_trajectory


def put(path,value):publish(path,json.dumps(value,sort_keys=True,allow_nan=False).encode())


def source(expected=None):
    import magus
    from source_git_identity import git_identity
    root=Path(magus.__file__).resolve().parents[1];git=git_identity(root)
    if git['dirty'] or git['commit']!=plan.PIN or hashlib.sha256((root/'aimlab-tools/manifest.json').read_bytes()).hexdigest()!=plan.MANIFEST or expected and root!=Path(expected).resolve(strict=True):raise ValueError('Select the registered clean MAGUS checkout')


def inspect(root,function,parameters,names,programs):
    from magus_cpu_input import mapping
    from magus_native_models import review
    op=plan.operation(function,parameters);names=plan.filenames(function,names);cfg=mapping(root/'config.yaml',None);stages=plan.config(op,cfg,names)
    inputs={n:identity(root/n,root)['sha256'] for n in sorted(names)}
    if function=='calculate':inspect_trajectory(root/'structures.traj',root)
    # Reject executable YAML tags without imposing a mapping shape on arbitrary project data.
    import yaml
    from magus_cpu_input import InputLoader
    for name in names:
        if name.endswith(('.yaml','.yml')):
            raw=(root/name).read_bytes()
            if len(raw)>128<<10:raise ValueError('Native YAML exceeds 128 KiB')
            yaml.load(raw,Loader=InputLoader)
        if name.endswith('/msim_train.txt'):
            import shlex
            text=(root/name).read_text()
            if any(c in text for c in ';|&<>`$\\') or any(not token.startswith('-') and any(c in token for c in '\r\n') for token in shlex.split(text)):raise ValueError('MatterSim training settings contain flags and literal values, not shell commands')
    models=review(root,stages,programs)
    return {'plan':op,'stages':stages,'inputs':inputs,'models':models,'programs':programs}


def observation(root,checked):
    meta=identity(root/plan.REPORT,root)
    if meta['size']>1<<20:raise ValueError('Oversized native operation receipt')
    q=json.loads((root/plan.REPORT).read_bytes())
    if q.get('review')!=checked:raise ValueError('Native operation differs from the reviewed project files, plugin or allocation')
    assets=q['artifacts']
    for name,expected in assets.items():
        if identity(root/name,root)!=expected:raise ValueError('Native result changed: '+name)
    assets={**assets,plan.REPORT:meta}
    return {'status':'passed','path':q['trajectory'],'frames':q['frames'],'artifacts':assets,'native_operation':{'plan':checked['plan'],'stages':[{'stage':s['stage'],'plugin':s['plugin']} for s in checked['stages']],'models':checked['models']['selections']},'scope':'Native plugin invocation and finite stored E/F labels; production execution and scientific accuracy are not certified'}


def archive(root,work,models,protected=()):
    # Serialized resource models, trusted scripts and licensed PAW data are not exported as project results.
    excluded={'POTCAR'};members=[];omitted=[];total=0
    model_names={s['destination'] for s in models['selections']};seed_hashes=set(protected)|{s['sha256'] for s in models['selections'] if s['kind']!='directory'}
    for file in sorted(work.rglob('*')):
        if not file.is_file() or file.is_symlink() or file.name in excluded or file.is_relative_to(work/'inputFold') or file.suffix in ('.py','.pyc','.sh','.so','.dll'):continue
        if '.native-bin' in file.parts:continue
        if file.suffix in ('.pt','.pth','.pb','.model') and not file.is_relative_to(work/'mlFold'):continue
        if any(part in model_names for part in file.relative_to(work).parts) and not file.is_relative_to(work/'mlFold'):continue
        if file.resolve(strict=True)!=file:raise ValueError('Linked native artifact')
        size=file.stat().st_size
        if total+size>120<<20 or len(members)>=4096:
            omitted.append({'path':file.relative_to(work).as_posix(),'size':size});continue
        if seed_hashes:
            from magus_native_models import sha
            if sha(file) in seed_hashes:continue
        total+=size;members.append(file)
    with zipfile.ZipFile(root/plan.ARCHIVE,'x',zipfile.ZIP_DEFLATED) as z:
        for p in members:z.write(p,p.relative_to(work).as_posix())
        z.writestr('aimatterlab-collection.json',json.dumps({'budget_bytes':120<<20,'omitted':omitted,'note':'Omitted files remain in native-work; resource models, scripts and PAW files are not exported.'},sort_keys=True))
    return identity(root/plan.ARCHIVE,root)


def execute(root,q):
    from magus_native_models import materialize
    from magus_native_process import binding
    from magus_native_compat import bind
    from magus.entrypoints.main import main as native
    from magus_frames import write_frames
    from ase.io import read
    op=q['plan'];work=root/'native-work';work.mkdir();events=[];before=Path.cwd();protected=set()
    for name in q['inputs']:
        dst=work/name;dst.parent.mkdir(exist_ok=True,parents=True);shutil.copyfile(root/name,dst)
    os.environ.update(HOME=str(work),XDG_CACHE_HOME=str(work/'.cache'),TORCH_HOME=str(work/'.cache/torch'),HF_HUB_OFFLINE='1',TRANSFORMERS_OFFLINE='1')
    (work/'.cache').mkdir()
    # Native calculate otherwise tries any MLCalculator in YAML even without the UI ML selection.
    if not op['ml']:
        import yaml
        card=work/'config.yaml';cfg=yaml.safe_load(card.read_bytes());cfg.pop('MLCalculator',None);card.write_text(yaml.safe_dump(cfg))
    argv=[op['function'],'structures.traj','-i','config.yaml','--mode',op['mode']] if op['function']=='calculate' else ['search','-i','config.yaml',*(['-m'] if op['ml'] else []),*(['--formula-pool','formula-pool.txt'] if 'formula-pool.txt' in q['inputs'] else [])]
    try:
        os.chdir(work)
        with materialize(work,q['models'],q['programs']) as protected,binding(work,q['programs'],events),bind(work,q['stages'],q['programs'],op['device'],events):
            sys.argv=['magus',*argv]
            if op['function']=='calculate':
                # Match the native entrypoint without its broad ML->reference fallback.
                from magus.parameters import magusParameters
                from magus.entrypoints.main import set_logger
                from ase.io import write
                set_logger(level='INFO',log_path='log.txt',formatter_para=False)
                parameters=magusParameters('config.yaml');calculator=parameters.MLCalculator if op['ml'] else parameters.MainCalculator
                frames=read('structures.traj',index=':');write('out.traj',calculator.scf(frames) if op['mode']=='scf' else calculator.relax(frames))
            else:native()
    except Exception as error:
        put(root/'native-failure.json',{'plan':op,'error':str(error),'subprocesses':events[:128]})
        archive(root,work,q['models'],protected)
        if (work/'log.txt').is_file():shutil.copyfile(work/'log.txt',root/'native-log.txt')
        raise
    finally:os.chdir(before)
    if (work/'log.txt').is_file():shutil.copyfile(work/'log.txt',root/'native-log.txt')
    bundle=archive(root,work,q['models'],protected)
    ready={(e['calculator'],e['stage']) for e in events if e.get('kind')=='calculator' and e['status']=='ready'}
    expected={(s['plugin'],s['stage']) for s in q['stages']}
    if not expected<=ready:raise ValueError('A selected native calculator failed to initialize; no reference-calculator fallback is accepted')
    if any(identity(root/n,root)['sha256']!=h for n,h in q['inputs'].items()):raise ValueError('Original project inputs changed during native execution')
    if op['function']=='calculate':path=work/'out.traj';target='out.traj'
    else:
        import re
        paths=[p for p in (work/'results').glob('gen*.traj') if re.fullmatch(r'gen[0-9]+\.traj',p.name)]
        if not paths:raise ValueError('Native search produced no generation trajectory; inspect native-work/log.txt')
        path=max(paths,key=lambda p:int(re.search(r'[0-9]+',p.name)[0]));target='final-generation.traj'
    count=inspect_trajectory(path,work,calculated=True)
    shutil.copyfile(path,root/target);out=identity(root/target,root);view=write_frames(root,target,out['sha256'],count)
    assets={target:out,view.name:identity(view,root),plan.ARCHIVE:bundle,**({'native-log.txt':identity(root/'native-log.txt',root)} if (root/'native-log.txt').is_file() else {})}
    report={'review':q,'argv':argv,'subprocesses':events[:128],'subprocess_events_total':len(events),'trajectory':target,'frames':count,'artifacts':assets,'scientific_status':'not_independently_verified'}
    put(root/plan.REPORT,report);return observation(root,q)


def main():
    action=sys.argv[1];root=Path.cwd()
    if action=='observe':
        req=json.load(sys.stdin);print(json.dumps(observation(Path(req['directory']).resolve(),req['checked'])));return
    if action=='inspect':
        req=json.load(sys.stdin);source(req['source']);programs=json.loads(os.environ.get('AIMATTERLAB_MAGUS_PROGRAMS','{}'));q=inspect(Path(req['directory']).resolve(),req['function'],req['parameters'],req['names'],programs)
        print(json.dumps({'status':'passed','native_operation':q,'scientific_status':'not_run'}));return
    if action not in ('local','queue','execute'):raise ValueError('Unknown native operation')
    function,device=sys.argv[2:4];parameters=json.loads(sys.argv[4]);op=plan.operation(function,parameters)
    if op['device']!=device:raise ValueError('Native device differs from its allocation')
    source(sys.argv[5] if action=='local' else None)
    mask=os.environ.get('CUDA_VISIBLE_DEVICES','')
    if device=='cpu':os.environ['CUDA_VISIBLE_DEVICES']=''
    elif not mask or ',' in mask:raise ValueError('Select one allocated CUDA device')
    if action=='queue':
        ctrl=root.parent/'.studio/run.json'
        if ctrl.resolve(strict=True)!=ctrl or ctrl.stat().st_size>2<<20:raise ValueError('Invalid queue invocation')
        r=json.loads(ctrl.read_bytes());b=r['bound_invocation'];v=b['version'];owner=b['owner'];entry=str(Path(__file__).resolve());recipe='magus-native-'+function+'-'+device
        setup=owner.get('kind')=='configuration' and 'activation_id' not in v;job=owner.get('kind')=='magus-job' and owner.get('activation_id')==v.get('activation_id') and r['engine']=='private.'+recipe
        if not (setup or job) or v['tool_executable']!=entry or b['argv']!=r['command'] or r['command'][1:]!=[entry,*sys.argv[1:]] or r['resources']['gpus']!=int(device=='cuda'):raise ValueError('Native invocation differs from the authorized project or configuration')
        names={s['name']:s['sha256'] for s in r['snapshots']};programs=v.get('magus_programs',{})
        for p in programs.values():
            if not any(v['resolved_files'].get(k)==p['path'] and h==p['sha256'] for k,h in v['files'].items()):raise ValueError('Registered native program is absent from the reviewed closure')
        q=inspect(root,function,parameters,names,programs)
        if q['inputs']!=names:raise ValueError('Native inputs differ from this job')
    else:
        q=json.loads(os.environ['AIMATTERLAB_NATIVE_REVIEW']);programs=json.loads(os.environ.get('AIMATTERLAB_MAGUS_PROGRAMS','{}'))
        if inspect(root,function,parameters,q['inputs'],programs)!=q:raise ValueError('Native operation changed since the project review')
    if action=='local':
        from magus_native_process import isolation
        sandbox=programs.get('bwrap')
        if not sandbox:raise ValueError('Register bwrap for offline native plugin execution')
        cmd=[sys.executable,'-I','-B',str(Path(__file__).resolve()),'execute',function,device,sys.argv[4]]
        subprocess.run(isolation(root,sandbox,cmd,device),check=True);return
    obs=execute(root,q)
    if action=='queue':put(root/'magus-receipt.json',{'status':'passed','source_commit':plan.PIN,'function':function,'native_exit_code':0,'output_validation':obs})


if __name__=='__main__':main()
