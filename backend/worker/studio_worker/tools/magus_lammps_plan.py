"""Queue contracts for the same metal-unit LAMMPS single-point drivers as local projects."""
import hashlib
import json
import os
from pathlib import Path
import re

DRIVER='magus_lammps_queue.py'
RECIPES={'magus-calculate-lammps-lj':'lj/cut','magus-calculate-lammps-eam':'eam/alloy'}
REPORT='lammps-batch.json'
BINDING='lammps-binding.json'
ARCHIVE='lammps-native.zip'
OUTPUTS=(REPORT,BINDING,ARCHIVE,'out.traj','magus-frames.jsonl','magus-receipt.json')
DEPENDENCIES=['lmp','bwrap']
ARGV=['calculate','structures.traj','-i','config.yaml','--mode','scf']
HEX=re.compile(r'[a-f0-9]{64}')


def files(style,stage='LM'):
    if style not in RECIPES.values() or not isinstance(stage,str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,63}',stage):raise ValueError('Choose a named LAMMPS stage and a supported single-point template')
    base={'config':('config.yaml','yaml'),'structures':('structures.traj','ase-traj'),'template':(f'inputFold/{stage}/in.scf','text')}
    if style=='eam/alloy':base['potential']=(f'inputFold/{stage}/potential.eam.alloy','eam-alloy')
    return base


def ports(style,names):
    candidates=[n.split('/')[1] for n in names if n.startswith('inputFold/') and n.endswith('/in.scf') and n.count('/')==2]
    if len(candidates)!=1:raise ValueError('Bind one inputFold/<stage>/in.scf')
    io=files(style,candidates[0]);expected={n for n,_ in io.values()}
    if expected!=set(names):raise ValueError('LAMMPS project files differ from the selected pair style')
    return io


def helpers(style):
    return ['magus_lammps_plan.py','magus_lammps.py','magus_cpu_input.py','magus_cpu_output.py','magus_tblite_queue.py','source_git_identity.py','magus_frames.py',*(['magus_lammps_eam.py'] if style=='eam/alloy' else [])]


def programs(definition,profile):
    if definition.get('id') not in RECIPES:return None
    from .resource_tool_manifest import file_receipt
    executables=profile['environment']['executables']
    if definition.get('dependencies')!=DEPENDENCIES or any(not executables.get(k) or not os.access(executables[k],os.X_OK) for k in DEPENDENCIES):raise ValueError('Register lmp and bwrap in the selected queue environment')
    return {'lmp':file_receipt(executables['lmp'])}


def binding(style,rt,version):
    libs=rt['libraries']
    if (style not in RECIPES.values() or not isinstance(version,str) or not 0<len(version)<=160 or not isinstance(libs,dict) or not libs or not all(Path(k).is_absolute() and HEX.fullmatch(v) for k,v in libs.items()) or hashlib.sha256(json.dumps(libs,sort_keys=True).encode()).hexdigest()!=rt['libraries_sha256'] or not HEX.fullmatch(rt['program_sha256']) or not Path(rt['program']).is_absolute()):raise ValueError('Incomplete compute-node LAMMPS executable or linked-library identity')
    return {'pair_style':style,'version':version,'program':rt['program'],'program_sha256':rt['program_sha256'],'libraries_sha256':rt['libraries_sha256']}


def check_activation(style,version):
    q=version.get('magus_lammps');exe=version.get('magus_programs',{}).get('lmp')
    if not isinstance(q,dict) or not exe or q.get('pair_style')!=style or not isinstance(q.get('version'),str) or not 0<len(q['version'])<=160 or q.get('program')!=exe['path'] or q.get('program_sha256')!=exe['sha256'] or not isinstance(q.get('libraries_sha256'),str) or not HEX.fullmatch(q['libraries_sha256']):raise ValueError('Use a queue-tested LAMMPS executable, pair style and ELF library set')
    return q


def collection(run):
    entry=str(Path(__file__).with_name(DRIVER).resolve());argv=run.get('command') or [];version=(run.get('bound_invocation') or {}).get('version',{})
    if len(argv)!=4 or argv[1:3]!=[entry,'queue'] or argv[-1] not in RECIPES.values() or version.get('tool_executable')!=entry:return ()
    return tuple('simulation/'+n for n in OUTPUTS)
