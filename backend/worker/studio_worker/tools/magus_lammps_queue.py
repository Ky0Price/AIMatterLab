"""Run the native serial LAMMPS plugin against frozen project inputs on the assigned node."""
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
from types import SimpleNamespace

if __name__=='__main__' and not sys.flags.isolated:
    os.execv(sys.executable,[sys.executable,'-I','-B',str(Path(__file__).resolve()),*sys.argv[1:]])
sys.path.insert(0,str(Path(__file__).resolve().parent))
import magus_lammps_plan as plan


@contextmanager
def native_command(exe,root,expected_inputs):
    import magus.calculators.lammps as lm
    from magus_cpu_output import identity
    argv=[exe,'-in','in.lammps','-log','log.lammps','-screen','none'];original=lm.subprocess;calls=[]
    def call(command,*,shell):
        folder=Path.cwd()
        if not shell or command!=shlex.join(argv) or not folder.is_relative_to(root/'calcFold'):raise ValueError('Unexpected native LAMMPS invocation')
        for name,digest in expected_inputs.items():
            if identity(folder/name,root)['sha256']!=digest:raise ValueError('LAMMPS frame input differs from its frozen project file: '+name)
        calls.append(folder.relative_to(root).as_posix())
        return subprocess.run(argv,cwd=folder,stdin=subprocess.DEVNULL,check=False).returncode
    lm.subprocess=SimpleNamespace(call=call)
    try:yield calls
    finally:lm.subprocess=original


def execute(root,style):
    import magus
    import magus_lammps as lj
    from magus_cpu_input import mapping
    from magus_cpu_output import identity,inspect_trajectory,publish
    from magus_frames import write_frames
    from magus_tblite_queue import _write_archive
    from source_git_identity import git_identity
    commit='eff10ec6c1edf641b57fc320883f01ae21b51e5c';manifest_sha='abcc255216d69a5b2f388715716dc80f9a9671fa7db886a5fa75ccfa9a5a28db'
    source=Path(magus.__file__).resolve().parents[1];manifest=source/'aimlab-tools/manifest.json';git=git_identity(source)
    if git['dirty'] or git['commit']!=commit or manifest.resolve()!=manifest or hashlib.sha256(manifest.read_bytes()).hexdigest()!=manifest_sha:raise ValueError('Select the reviewed clean MAGUS installation')
    record=root.parent/'.studio/run.json'
    if record.resolve(strict=True)!=record or record.stat().st_size>2<<20:raise ValueError('Invalid scheduler invocation record')
    run=json.loads(record.read_bytes());b=run['bound_invocation'];v=b['version'];owner=b['owner'];exe=v['magus_programs']['lmp'];entry=str(Path(__file__).resolve())
    if run['resources']['gpus'] or b['argv']!=run['command'] or run['command'][1:]!=[entry,'queue',style] or v['tool_executable']!=entry or not any(v['resolved_files'].get(p)==exe['path'] and h==exe['sha256'] for p,h in v['files'].items()):raise ValueError('LAMMPS program or allocation differs from the reviewed queue invocation')
    setup=owner['kind']=='configuration' and 'activation_id' not in v and 'magus_lammps' not in v
    if not setup and (owner['kind']!='magus-job' or not owner.get('activation_id') or owner['activation_id']!=v.get('activation_id') or plan.RECIPES.get(run['engine'].removeprefix('private.'))!=style):raise ValueError('Use the project activation for this LAMMPS pair style')
    binary=Path(exe['path']);tested=None if setup else plan.check_activation(style,v)
    if binary.resolve(strict=True)!=binary or binary.stat().st_size!=exe['size'] or lj.sha(binary)!=exe['sha256']:raise ValueError('Registered LAMMPS program changed before loader inspection')
    rt=lj.runtime(binary)
    if rt['program']!=exe['path'] or rt['program_sha256']!=exe['sha256'] or tested and tested['libraries_sha256']!=rt['libraries_sha256']:raise ValueError('LAMMPS program or linked libraries changed since review')
    for key in list(os.environ):
        if key.startswith('LD_') or key in ('LAMMPS_POTENTIALS','LAMMPS_PLUGIN_PATH'):os.environ.pop(key,None)
    os.environ.update(AIMATTERLAB_LMP_EXECUTABLE=exe['path'],AIMATTERLAB_LMP_SHA256=exe['sha256'],AIMATTERLAB_LMP_LIBRARIES=rt['libraries_sha256'],OMP_NUM_THREADS='1',CUDA_VISIBLE_DEVICES='')
    frozen={s['name']:s['sha256'] for s in run['snapshots']};io=plan.ports(style,frozen)
    def check_inputs():
        if any(identity(root/n,root)['sha256']!=h for n,h in frozen.items()):raise ValueError('LAMMPS inputs differ from the frozen project files')
    check_inputs();cfg=mapping(root/'config.yaml',{'symbols','formula','MainCalculator'});c=cfg['MainCalculator']
    if not isinstance(c,dict) or c.get('calculator')!='lammps' or plan.files(style,c.get('jobPrefix'))!=io:raise ValueError('Select the LAMMPS stage containing the reviewed template')
    n=inspect_trajectory(root/'structures.traj',root);driver=lj
    if style=='eam/alloy':import magus_lammps_eam as driver
    params={'mode':'scf'};sys.argv=['magus',*plan.ARGV]
    expected={'in.lammps':frozen[io['template'][0]]}
    if style=='eam/alloy':expected['potential.eam.alloy']=frozen[io['potential'][0]]
    with native_command(exe['path'],root,expected) as calls:driver.main()
    q=driver.observe(root,cfg,params);check_inputs()
    if len(calls)!=n or len(q['frames'])!=n or inspect_trajectory(root/'out.traj',root,calculated=True)!=n:raise ValueError('Expected one native LAMMPS invocation and one output per input frame')
    for call,frame in zip(calls,q['frames'],strict=True):
        if call!=(frame['directory'] if style=='lj/cut' else str(Path(frame['directory']).parent)):raise ValueError('LAMMPS invocation ran in a different stage directory')
    out=identity(root/'out.traj',root);actual=plan.binding(style,rt,q['version']);raw_name='lammps-results.json'
    if (tested and actual!=tested or q.get('pair_style','lj/cut')!=style or q['program_sha256']!=exe['sha256'] or q['libraries_sha256']!=rt['libraries_sha256'] or q['input_sha256']!=frozen['structures.traj'] or q['config_sha256']!=frozen['config.yaml'] or q['output_sha256']!=out['sha256'] or q['template_sha256']!=frozen[io['template'][0]] or style=='eam/alloy' and q['potential']['sha256']!=frozen[io['potential'][0]]):raise ValueError('Observed LAMMPS result differs from the selected program, pair style or project snapshots')
    evidence={k:a['sha256'] for k,a in q['files'].items()};evidence.update({n:identity(root/n,root)['sha256'] for n in (raw_name,'lammps-runtime.json')})
    archive=_write_archive(root,plan.ARCHIVE,evidence);summary={k:v for k,v in q.items() if k!='files'}
    summary.update(pair_style=style,inputs=frozen,native_calls=len(calls),archive={'name':plan.ARCHIVE,**identity(archive,root)})
    def put(name,data):publish(root/name,json.dumps(data,sort_keys=True,allow_nan=False).encode())
    put(plan.BINDING,actual);summary['binding_sha256']=identity(root/plan.BINDING,root)['sha256']
    put(plan.REPORT,summary);write_frames(root,'out.traj',out['sha256'],n)
    put('magus-receipt.json',{'function':'calculate','argv':plan.ARGV,'source_commit':commit,'native_exit_code':0,'status':'passed','output_validation':{'path':'out.traj','frames':n,'artifacts':{k:identity(root/k,root) for k in plan.OUTPUTS if k!='magus-receipt.json'}}})


if __name__=='__main__':
    if len(sys.argv)!=3 or sys.argv[1]!='queue' or sys.argv[2] not in plan.RECIPES.values():raise ValueError('Select a reviewed LAMMPS single-point recipe')
    execute(Path.cwd(),sys.argv[2])
