"""Input and executable contracts for project-owned, neutral H/C SCC-DFTB calculations."""
from pathlib import Path,PurePosixPath
import os
import re

RECIPE='magus-calculate-dftb'
DRIVER='magus_dftb_queue.py'
RUNTIME='dftb-binding.json'
BATCH='dftb-batch.json'
ARCHIVE='dftb-native.zip'
OUTPUTS=(RUNTIME,BATCH,ARCHIVE,'out.traj','magus-frames.jsonl','magus-receipt.json')
HELPERS=('magus_dftb_plan.py','magus_dftb.py','magus_lammps.py','magus_cpu_input.py','magus_cpu_output.py','magus_tblite_queue.py','magus_frames.py','source_git_identity.py')
DEPS=['dftb','bwrap']
ARGV=['calculate','structures.traj','-i','config.yaml','--mode','scf']
DIGEST=re.compile('[a-f0-9]{64}')


def files(elements,stage='TB'):
    if elements not in ('H','C','HC') or not isinstance(stage,str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,63}',stage):raise ValueError('Select H, C, or H+C for a named SCC-DFTB stage')
    base='inputFold/'+stage+'/'
    return {'config':('config.yaml','yaml'),'structures':('structures.traj','ase-traj'),'template':(base+'dftb.yaml','yaml'),**{a+'-'+b:(base+a+'-'+b+'.skf','slater-koster') for a in elements for b in elements}}


def ports(elements,names):
    names=set(names);stages=[n.split('/')[1] for n in names if n.startswith('inputFold/') and n.endswith('/dftb.yaml') and n.count('/')==2]
    if len(stages)!=1:raise ValueError('Bind one project DFTB settings file under inputFold/<stage>')
    expected=files(elements,stages[0])
    if {n for n,_ in expected.values()}!=names:raise ValueError('Bind one SKF for every ordered element pair, including both H-C and C-H for H+C')
    return expected


def reported_pairs(text,stage,bound):
    """DFTB+ need not print both mixed directions. Retain what it actually lists."""
    sections=re.findall(r'^Reading SK-files:[ \t]*\r?\n(.*?)^Done\.[ \t]*\r?$',text,re.M|re.S)
    if not sections:return None
    if len(sections)!=1:raise ValueError('Ambiguous DFTB+ parameter-file listing')
    listed=[]
    for line in sections[0].splitlines():
        name=line.strip()
        if not name:continue
        prefix='../../../inputFold/'+stage+'/'
        path=name.removeprefix('../../../')
        if not name.startswith(prefix) or path not in bound:raise ValueError('DFTB+ reported a Slater–Koster path outside the supplied pair set')
        listed.append(path)
    return listed


def programs(definition,profile):
    if definition.get('id')!=RECIPE:return None
    from .resource_tool_manifest import file_receipt
    exes=profile['environment']['executables']
    if definition.get('dependencies')!=DEPS or not all(exes.get(k) and os.access(exes[k],os.X_OK) for k in DEPS):raise ValueError('Register DFTB+ as dftb and register bwrap on the selected resource')
    return {'dftb':file_receipt(exes['dftb'])}


def checked(version):
    v=version.get('magus_dftb');exe=version.get('magus_programs',{}).get('dftb')
    if not isinstance(v,dict) or not exe or v.get('program')!=exe['path'] or not PurePosixPath(exe['path']).is_absolute() or v.get('program_sha256')!=exe['sha256'] or any(not isinstance(v.get(k),str) or not DIGEST.fullmatch(v[k]) for k in ('program_sha256','libraries_sha256','ase_driver_sha256')) or any(not isinstance(v.get(k),str) or not 0<len(v[k])<=160 for k in ('release','ase','numpy')):raise ValueError('Use the DFTB+ executable and interfaces tested on the selected compute node')
    return v


def authorize(run,elements,entry):
    files(elements);b=run['bound_invocation'];v=b['version'];owner=b['owner'];exe=v['magus_programs']['dftb'];cmd=run['command']
    if run['resources']['gpus']!=0 or b['argv']!=cmd or cmd[1:]!=[entry,'queue',elements] or v['tool_executable']!=entry or not any(v['resolved_files'].get(k)==exe['path'] and h==exe['sha256'] for k,h in v['files'].items()):raise ValueError('DFTB+ allocation, executable or arguments differ from the reviewed job')
    if run['engine']=='installation.check' and owner.get('kind')=='configuration' and owner.get('id') and 'activation_id' not in v and 'magus_dftb' not in v:return None
    if run['engine']!='private.'+RECIPE or owner.get('kind')!='magus-job' or not owner.get('activation_id') or owner['activation_id']!=v.get('activation_id'):raise ValueError('Select the DFTB+ activation authorized for this project')
    return checked(v)


def collection(run):
    entry=str(Path(__file__).with_name(DRIVER).resolve());cmd=run.get('command') or [];v=(run.get('bound_invocation') or {}).get('version',{})
    if len(cmd)!=4 or cmd[1:3]!=[entry,'queue'] or cmd[3] not in ('H','C','HC') or v.get('tool_executable')!=entry:return ()
    return tuple('simulation/'+n for n in OUTPUTS)
