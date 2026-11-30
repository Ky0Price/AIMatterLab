"""Run the native endmember summary over frozen trajectories in a reviewed CPU allocation."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

if __name__=='__main__' and not sys.flags.isolated:
    os.execv(sys.executable,[sys.executable,'-I','-B',str(Path(__file__).resolve()),*sys.argv[1:]])
sys.path.insert(0,str(Path(__file__).resolve().parent))
import magus_phase_plan as phase


def execute(root,entry,option_text):
    import magus
    from source_git_identity import git_identity
    from magus_cpu_output import identity,publish
    from magus_utilities import PIN,OUT
    from magus_ternary_summary import observe
    from magus_tblite_queue import _write_archive
    record=root.parent/'.studio/run.json'
    if record.resolve(strict=True)!=record or record.stat().st_size>2<<20:raise ValueError('Invalid queue invocation record')
    run=json.loads(record.read_bytes());bound=run['bound_invocation'];v=bound['version'];owner=bound['owner'];rt=phase.binding(phase.runtime())
    if run['resources']['gpus']!=0 or bound['argv']!=run['command'] or run['command'][1:]!=[entry,'queue',option_text] or v['tool_executable']!=entry:raise ValueError('Phase summary invocation differs from the reviewed allocation')
    configuring=owner.get('kind')=='configuration' and 'activation_id' not in v
    authorized=(owner.get('kind')=='magus-job' and run['engine']=='private.'+phase.RECIPE and owner.get('activation_id') and owner['activation_id']==v.get('activation_id') and v.get('magus_phase')==rt)
    if not (configuring or authorized):raise ValueError('Select the compute-tested phase summary in the authorized project')
    source=Path(magus.__file__).resolve().parents[1];manifest=source/'aimlab-tools/manifest.json';git=git_identity(source)
    if git['dirty'] or git['commit']!=PIN or manifest.resolve()!=manifest or hashlib.sha256(manifest.read_bytes()).hexdigest()!='abcc255216d69a5b2f388715716dc80f9a9671fa7db886a5fa75ccfa9a5a28db':raise ValueError('Select the clean pinned MAGUS installation')
    frozen={s['name']:s['sha256'] for s in run['snapshots']};p,argv=phase.queue_options(option_text,frozen)
    if {n:identity(root/n,root)['sha256'] for n in frozen}!=frozen:raise ValueError('Phase inputs changed after draft review')
    driver=Path(entry).with_name('magus_ternary_summary.py');env={**os.environ,'MPLBACKEND':'Agg','MPLCONFIGDIR':str(root/'mpl-cache'),'CUDA_VISIBLE_DEVICES':''}
    with (root/OUT).open('xb') as out:
        subprocess.run([sys.executable,'-I','-B',str(driver),*argv],cwd=root,env=env,stdin=subprocess.DEVNULL,stdout=out,check=True)
    inspected=observe(root,frozen,p);q=inspected[phase.report_field(len(p['boundary']))]
    if {n:f['sha256'] for n,f in q['inputs'].items()}!=frozen:raise ValueError('Final hull inputs differ from the frozen trajectories')
    assets=q['outputs'];archive=_write_archive(root,phase.ARCHIVE,{n:a['sha256'] for n,a in assets.items()})
    bundle={'name':phase.ARCHIVE,**identity(archive,root)};report={**q,'runtime':rt,'archive':bundle,'options':p}
    def put(n,value):publish(root/n,json.dumps(value,sort_keys=True,allow_nan=False).encode())
    put(phase.REPORT,report);put(phase.RUNTIME,rt)
    out={n:identity(root/n,root) for n in (phase.REPORT,phase.RUNTIME,phase.ARCHIVE)}
    if out[phase.ARCHIVE]['sha256']!=bundle['sha256']:raise ValueError('Phase archive changed after creating the report')
    put('magus-receipt.json',{'function':'summary','source_commit':PIN,'argv':argv,'status':'passed','native_exit_code':0,'output_validation':{'path':phase.REPORT,'artifacts':out}})


if __name__=='__main__':
    if len(sys.argv)!=3 or sys.argv[1]!='queue':raise ValueError('Select a reviewed phase-summary job')
    execute(Path.cwd(),str(Path(__file__).resolve()),sys.argv[2])
