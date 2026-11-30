"""Dispatch a reviewed system-collection OpenKIM model through the existing local MAGUS drivers."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys

if __name__=='__main__' and not sys.flags.isolated:
    os.execv(sys.executable,[sys.executable,'-I','-B',str(Path(__file__).resolve()),*sys.argv[1:]])
sys.path.insert(0,str(Path(__file__).resolve().parent))
import magus_kim_plan as plan


from contextlib import contextmanager


@contextmanager
def watch_constructors(rt):
    from ase.calculators.kim.kimmodel import KIMModelCalculator
    from magus.calculators import kim as plugin
    import magus_kim as kim
    factory=plugin.KIM;calls=[]
    def create(name):
        if name!=rt['model']['id'] or kim.catalog(name,expected=rt)!=rt:raise ValueError('Native KIM constructor selected another model or implementation')
        calc=factory(name)
        if not isinstance(calc,KIMModelCalculator) or calc.model_name!=name or Path(rt['driver']['path']) not in kim.mapped():raise ValueError('Native model constructor did not map the reviewed OpenKIM driver')
        calls.append(name);return calc
    plugin.KIM=create
    try:yield calls
    finally:plugin.KIM=factory
    if calls!=[rt['model']['id']]*2:raise ValueError('Expected native relaxation and single-point KIM calculators to load the same Portable Model')


def run(root,record,fn,geometry):
    from magus_cpu_input import check as inspect_inputs,mapping
    from magus_cpu_output import check as inspect_outputs,identity,publish
    from magus_frames import write_frames
    from magus_tblite_queue import _write_archive
    mode,variable=plan.options(fn,geometry);target=plan.authorize(record,fn,geometry,str(Path(__file__).resolve()))
    frozen={s['name']:s['sha256'] for s in record['snapshots']};names={'config.yaml'}|({'structures.traj'} if fn=='calculate' else set())
    def check_files():
        if set(frozen)!=names or any(identity(root/n,root)['sha256']!=frozen[n] for n in names):raise ValueError('KIM job inputs differ from the frozen project files')
    check_files()
    for n in ('inputFold','calcFold','mlFold','results','Seeds','kim.log',*plan.outputs(fn)):
        if os.path.lexists(root/n):raise ValueError('Start this independent KIM job in a fresh calculation directory: '+n)
    cfg=mapping(root/'config.yaml',None);c=cfg.get('MainCalculator');model=c.get('model') if isinstance(c,dict) else None
    if not isinstance(model,str) or not plan.MODE.fullmatch(model) or target and target['model']['id']!=model:raise ValueError('Use the same installed Portable Model ID as the selected queue activation')
    if not isinstance(c,dict) or c.get('calculator') not in ('kim','KIM'):raise ValueError('Select a native KIM stage before loading a model')
    import magus_kim as kim
    observed=plan.binding(kim.catalog(model,expected=target))
    if target is not None and observed!=target:raise ValueError('Compute-node OpenKIM model, driver or implementation changed since activation')
    params={'kim_model':model,'kim_variable_cell':variable};argv=[fn,'-i','config.yaml']
    if fn=='calculate':
        params['mode']=mode;argv=['calculate','structures.traj','-i','config.yaml','--mode',mode]
    plan.check_config(cfg,observed,fn,geometry)
    review=inspect_inputs(fn,params,root)
    if review['models']!=[{'calculator':c['calculator'],'model':model,'sha256':observed['model']['sha256']}] or c['calculator'] not in ('kim','KIM'):raise ValueError('The reviewed MAGUS stage does not select the activated KIM model')
    # Native search needs its own run directory; no restart, external scheduler or automatic installation.
    if fn=='search':import magus_kim_search as driver
    else:driver=kim
    sys.argv=['magus',*argv]
    with watch_constructors(observed) as model_loads:driver.main(model,variable)
    obs=inspect_outputs('magus.'+fn,root,params);q=obs['kim_search' if fn=='search' else 'kim'];assets=obs['artifacts'];src=obs['path']
    report,loaded,trajectory=plan.names(fn);out=identity(root/src,root)
    if (q['runtime']!=observed or q['calculator']!=c['calculator'] or bool(q.get('variable_cell',False))!=variable or q['mode']!=('kim-search' if fn=='search' else mode) or q['config_sha256']!=frozen['config.yaml'] or out['sha256']!=q['final_sha256' if fn=='search' else 'output_sha256'] or fn=='calculate' and q['input_sha256']!=frozen['structures.traj']):raise ValueError('KIM output does not match the reviewed model, operation or project inputs')
    check_files();check_hash=lambda n:identity(root/n,root)['sha256']
    if fn=='search':
        with (root/src).open('rb') as a,(root/trajectory).open('xb') as b:shutil.copyfileobj(a,b)
    if check_hash(trajectory)!=out['sha256']:raise ValueError('Collected KIM trajectory differs from the inspected endpoint')
    write_frames(root,trajectory,out['sha256'],obs['frames'])
    def save(n,v):publish(root/n,json.dumps(v,sort_keys=True,allow_nan=False).encode())
    save(plan.RUNTIME,observed)
    # Member names originate in the local observer, not project-supplied file lists.
    evidence={n:m['sha256'] for n,m in q['files'].items()};members={**frozen,**evidence,report:assets[report]['sha256'],loaded:check_hash(loaded),plan.RUNTIME:check_hash(plan.RUNTIME),src:out['sha256']}
    _write_archive(root,plan.ARCHIVE,members)
    index={'function':fn,'geometry':geometry,'stage':c['jobPrefix'],'calculator':c['calculator'],'inputs':frozen,'binding':observed,'binding_sha256':check_hash(plan.RUNTIME),'trajectory':trajectory,'trajectory_sha256':out['sha256'],'report':report,'report_sha256':check_hash(report),'archive_sha256':check_hash(plan.ARCHIVE),'frames':obs['frames']}
    index.update(model_loads=model_loads,result={k:v for k,v in q.items() if k!='files'},loaded_sha256=check_hash(loaded),view_sha256=check_hash('magus-frames.jsonl'))
    save(plan.BATCH,index)
    artifacts={n:identity(root/n,root) for n in plan.outputs(fn) if n!='magus-receipt.json'}
    save('magus-receipt.json',{'status':'passed','native_exit_code':0,'function':fn,'source_commit':COMMIT,'argv':argv,'magus_kim':observed,'output_validation':{'status':'passed','path':trajectory,'frames':obs['frames'],'artifacts':artifacts}})


COMMIT='eff10ec6c1edf641b57fc320883f01ae21b51e5c'
MANIFEST='abcc255216d69a5b2f388715716dc80f9a9671fa7db886a5fa75ccfa9a5a28db'


def main():
    import magus
    from source_git_identity import git_identity
    root=Path.cwd();source=Path(magus.__file__).resolve().parents[1];manifest=source/'aimlab-tools/manifest.json';git=git_identity(source)
    if git['dirty'] or git['commit']!=COMMIT or manifest.resolve()!=manifest or hashlib.sha256(manifest.read_bytes()).hexdigest()!=MANIFEST:raise ValueError('Select the reviewed clean MAGUS installation')
    control=root.parent/'.studio/run.json'
    if control.resolve(strict=True)!=control or control.stat().st_size>2<<20:raise ValueError('Invalid scheduler invocation record')
    os.environ['CUDA_VISIBLE_DEVICES']='';run(root,json.loads(control.read_bytes()),*sys.argv[1:])


if __name__=='__main__':main()
