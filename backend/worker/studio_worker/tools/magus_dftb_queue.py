"""Run the existing native SCC-DFTB adapter inside one authorized compute allocation."""
from collections import Counter
from contextlib import contextmanager
import hashlib
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys

if __name__=='__main__' and not sys.flags.isolated:
    os.execv(sys.executable,[sys.executable,'-I','-B',str(Path(__file__).resolve()),*sys.argv[1:]])
sys.path.insert(0,str(Path(__file__).resolve().parent))
import magus_dftb_plan as plan

COMMIT='eff10ec6c1edf641b57fc320883f01ae21b51e5c'
MANIFEST='abcc255216d69a5b2f388715716dc80f9a9671fa7db886a5fa75ccfa9a5a28db'


def implementation():
    from importlib.metadata import version
    import ase.calculators.calculator as base
    import ase.calculators.dftb as dftb
    import ase.io.gen as gen
    import magus.calculators.dftbplus as plugin
    from magus_dftb import sha
    files={m.__name__:sha(m.__file__) for m in (base,dftb,gen,plugin)}
    return {'ase':version('ase'),'numpy':version('numpy'),'ase_driver_sha256':hashlib.sha256(json.dumps(files,sort_keys=True).encode()).hexdigest()}


@contextmanager
def launch_program(root,stage,exe,reviewed):
    from ase.calculators.dftb import Dftb
    from magus_dftb import executable,sha
    calls=[];original=Dftb.__dict__.get('execute');base=root/'calcFold'/stage
    def execute(calc):
        folder=Path(calc.directory);name=folder.name
        if folder.parent!=base or folder.resolve(strict=True)!=folder or not re.fullmatch(r'frame-\d{4}',name) or executable(exe['path'])!={'program':exe['path'],'program_sha256':exe['sha256']}:raise ValueError('DFTB+ process differs from the reviewed executable or native frame directory')
        for n,h in reviewed['sk_files'].items():
            if (root/n).resolve(strict=True)!=root/n or sha(root/n)!=h:raise ValueError('An ordered Slater–Koster pair changed before DFTB+ launch: '+n)
        input_path=folder/'dftb_in.hsd';out=folder/'dftb.out'
        if input_path.resolve(strict=True)!=input_path or out.resolve()!=out:raise ValueError('Unexpected DFTB+ input or output path')
        hsd_sha256=sha(input_path)
        with out.open('wb') as stdout:
            subprocess.run([exe['path']],cwd=folder,stdin=subprocess.DEVNULL,stdout=stdout,check=True)
        if sha(input_path)!=hsd_sha256:raise ValueError('DFTB+ input HSD changed during execution')
        calls.append({'directory':folder.relative_to(root).as_posix(),'hsd_sha256':hsd_sha256})
    Dftb.execute=execute
    try:yield calls
    finally:
        if original is None:del Dftb.execute
        else:Dftb.execute=original


def processed(text,reviewed,species):
    """Read the processed dftb_pin.hsd, including the ordered pair filename convention."""
    import numpy as np
    def field(block,key):
        m=re.findall(r'^\s*'+key+r'\s*=\s*([^\s{}]+)\s*$',block,re.M)
        if len(m)!=1:raise ValueError('Missing or ambiguous processed DFTB+ setting: '+key)
        return m[0].strip('"')
    def block(pattern):
        m=re.findall(pattern+r'\s*\{([^{}]*)\}',text)
        if len(m)!=1:raise ValueError('Missing or ambiguous DFTB+ parameter block: '+pattern)
        return m[0]
    sk=block(r'\bSlaterKosterFiles\s*=\s*Type2FileNames');angular=block(r'\bMaxAngularMomentum\s*=');grid=block(r'\bKPointsAndWeights\s*=\s*SupercellFolding');mesh=reviewed['kpts']
    if not species or any(s not in ('C','H') for s in species):raise ValueError('Processed frame has unexpected species')
    limits={s:field(angular,s) for s in species};expected={'C':'p','H':'s'}
    if (field(sk,'Prefix')!='../../../inputFold/'+reviewed['stage']+'/' or field(sk,'Separator')!='-' or field(sk,'Suffix')!='.skf' or field(sk,'LowerCaseTypeName').lower()!='no' or any(v!=expected[k] for k,v in limits.items()) or not np.array_equal([float(x) for x in grid.split()],np.r_[np.diag(mesh).ravel(),[.5 if k%2==0 else 0 for k in mesh]])):raise ValueError('Processed DFTB+ basis, k mesh or ordered SKF filenames differ from the project settings')
    if (field(text,'SCC').lower()!='yes' or not math.isclose(float(field(text,'SCCTolerance')),reviewed['scc_tol'],rel_tol=1e-12,abs_tol=0) or int(field(text,'MaxSCCIterations'))!=reviewed['max_scc_iterations'] or float(field(text,'Charge'))!=0 or not re.search(r'\bSpinPolarisation\s*=\s*\{\s*\}',text)):raise ValueError('Processed DFTB+ charge, spin or SCC controls differ from the project settings')


def run(root,record,elements):
    from magus_lammps import runtime as loader_identity
    import magus_dftb as core
    from magus_cpu_input import mapping,check as review
    from magus_cpu_output import identity,inspect_trajectory,publish,check as observe
    from magus_frames import write_frames
    from magus_tblite_queue import _write_archive
    v=record['bound_invocation']['version'];tested=plan.authorize(record,elements,str(Path(__file__).resolve()));exe=v['magus_programs']['dftb']
    if core.executable(exe['path'])!={'program':exe['path'],'program_sha256':exe['sha256']} or Path(exe['path']).stat().st_size!=exe['size']:raise ValueError('Registered DFTB+ executable changed before loader inspection')
    for k in list(os.environ):
        if k.startswith('LD_') or k in ('DFTB_PREFIX','DFTB_COMMAND','ASE_DFTB_COMMAND'):os.environ.pop(k,None)
    os.environ.update(AIMATTERLAB_DFTB_EXECUTABLE=exe['path'],AIMATTERLAB_DFTB_SHA256=exe['sha256'],OMP_NUM_THREADS='1',OPENBLAS_NUM_THREADS='1',MKL_NUM_THREADS='1',CUDA_VISIBLE_DEVICES='')
    elf=loader_identity(exe['path']);rt={k:elf[k] for k in ('program','program_sha256','libraries_sha256')};rt.update(implementation())
    if tested and rt!={k:val for k,val in tested.items() if k!='release'}:raise ValueError('DFTB+ libraries or ASE interface changed since the compute-node configuration test')
    frozen={s['name']:s['sha256'] for s in record['snapshots']};ports=plan.ports(elements,frozen)
    def check_inputs():
        if len(frozen)!=len(record['snapshots']) or any(identity(root/n,root)['sha256']!=h for n,h in frozen.items()):raise ValueError('DFTB+ inputs differ from the frozen project files')
    check_inputs()
    for n in ('calcFold','results','mlFold',core.TRACE,core.REPORT,*plan.OUTPUTS):
        if os.path.lexists(root/n):raise ValueError('Use a fresh project DFTB+ directory: '+n)
    cfg=mapping(root/'config.yaml',{'MainCalculator','symbols','formula'});c=cfg.get('MainCalculator');stage=ports['template'][0].split('/')[1];params={'mode':'scf'}
    if not isinstance(c,dict) or c.get('calculator')!='dftb' or c.get('jobPrefix')!=stage or not isinstance(cfg.get('symbols'),list) or sorted(cfg['symbols'])!=sorted(elements):raise ValueError('Bind the declared DFTB+ stage and all ordered parameter pairs for its selected elements')
    n=inspect_trajectory(root/'structures.traj',root);reviewed,=review('calculate',params,root)['external_calculators'];sys.argv=['magus',*plan.ARGV]
    if reviewed['template_sha256']!=frozen[ports['template'][0]] or any(frozen[k]!=h for k,h in reviewed['sk_files'].items()):raise ValueError('DFTB+ input review differs from frozen parameter files')
    with launch_program(root,stage,exe,reviewed) as calls:core.main()
    obs=observe('magus.calculate',root,params);q=obs['dftb'];out=obs['artifacts']['out.traj'];check_inputs()
    if n!=obs['frames'] or n!=len(q['frames']) or q['inputs']!=frozen or q['output_sha256']!=out['sha256'] or any(q.get(k)!=val for k,val in reviewed.items()) or elf!=loader_identity(exe['path']):raise ValueError('DFTB+ observations differ from the reviewed implementation, parameters or trajectory')
    actual={**rt,'release':q['version']};plan.checked({**v,'magus_dftb':actual})
    if tested and tested!=actual:raise ValueError('Compute-node DFTB+ release changed since activation')
    counts=Counter(call['directory'] for call in calls);last={call['directory']:call['hsd_sha256'] for call in calls};dirs=[f'calcFold/{stage}/frame-{i:04d}' for i in range(n)]
    if set(dirs)!=set(counts):raise ValueError('Each DFTB+ frame needs its own observed process and native artifacts')
    listed=[]
    for d in dirs:
        listed.append(plan.reported_pairs((root/d/'dftb.out').read_text(),stage,reviewed['sk_files']))
        if last[d]!=q['files'][d+'/dftb_in.hsd']['sha256']:raise ValueError('The final DFTB+ process used another input HSD')
        with (root/d/'geo_end.gen').open() as gen:
            gen.readline();species=gen.readline().split()
        processed((root/d/'dftb_pin.hsd').read_text(),reviewed,species)
    hashed=lambda name:identity(root/name,root)['sha256']
    def put(name,value):publish(root/name,json.dumps(value,sort_keys=True,allow_nan=False).encode())
    put(plan.RUNTIME,actual);put('dftb-elf.json',elf);put('dftb-calls.json',calls)
    members={name:m['sha256'] for name,m in q['files'].items()};members.update({name:hashed(name) for name in (core.REPORT,core.TRACE,'dftb-calls.json','dftb-elf.json',plan.RUNTIME)})
    _write_archive(root,plan.ARCHIVE,members);write_frames(root,'out.traj',out['sha256'],n)
    put(plan.BATCH,{**{k:val for k,val in q.items() if k!='files'},'elements':elements,'mode':'scf','calls_per_frame':[counts[d] for d in dirs],'reported_sk_files':listed,'runtime':actual,'runtime_sha256':hashed(plan.RUNTIME),'archive_sha256':hashed(plan.ARCHIVE),'viewer_sha256':hashed('magus-frames.jsonl')})
    put('magus-receipt.json',{'function':'calculate','argv':plan.ARGV,'status':'passed','source_commit':COMMIT,'native_exit_code':0,'output_validation':{'status':'passed','path':'out.traj','frames':n,'artifacts':{k:identity(root/k,root) for k in plan.OUTPUTS if k!='magus-receipt.json'}}})


def main():
    import magus
    from source_git_identity import git_identity
    if len(sys.argv)!=3 or sys.argv[1]!='queue':raise ValueError('Choose the authorized DFTB+ SCC calculation')
    source=Path(magus.__file__).resolve().parents[1];manifest=source/'aimlab-tools/manifest.json';g=git_identity(source)
    if g['dirty'] or g['commit']!=COMMIT or manifest.resolve(strict=True)!=manifest or hashlib.sha256(manifest.read_bytes()).hexdigest()!=MANIFEST:raise ValueError('Use the clean fixed MAGUS installation')
    root=Path.cwd();ctrl=root.parent/'.studio/run.json'
    if ctrl.resolve(strict=True)!=ctrl or ctrl.stat().st_size>2<<20:raise ValueError('Invalid compute-node invocation record')
    run(root,json.loads(ctrl.read_bytes()),sys.argv[2])


if __name__=='__main__':main()
