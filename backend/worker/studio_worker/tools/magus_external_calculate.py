"""Bind an authorized program to the pinned MAGUS calculator, retaining native energies/forces."""
import json
import os
from pathlib import Path
import shlex
import sys

# Under -I the script directory is not on sys.path. Never import from an input directory.
if __name__=='__main__' and not sys.flags.isolated:
    os.execv(sys.executable,[sys.executable,'-I','-B',str(Path(__file__).resolve()),*sys.argv[1:]])
sys.path.insert(0,str(Path(__file__).resolve().parent))
import magus_external as ext


COMMIT = 'eff10ec6c1edf641b57fc320883f01ae21b51e5c'
MANIFEST = 'abcc255216d69a5b2f388715716dc80f9a9671fa7db886a5fa75ccfa9a5a28db'


def verify_source():
    import magus
    from source_git_identity import git_identity
    root=Path(magus.__file__).resolve().parents[1];git=git_identity(root)
    if git['dirty'] or git['commit']!=COMMIT:raise ValueError('Select the reviewed clean MAGUS checkout')
    if ext.digest(root/'aimlab-tools/manifest.json')!=MANIFEST:raise ValueError('Unexpected MAGUS declaration')


def check_input(root,name,mode,names):
    from magus_cpu_input import mapping
    from magus_cpu_output import inspect_trajectory
    from ase.io.trajectory import Trajectory
    cfg=mapping(root/'config.yaml',None)
    plan=ext.settings(name,mode,cfg,names)
    if name in ext.cards.NAMES:
        plan.update(ext.cards.inspect(root,plan))
        if name=='siesta':
            for n in plan['pseudopotentials'].values():
                p=root/n
                if p.resolve(strict=True)!=p or not p.is_file() or not 0<p.stat().st_size<=32<<20:raise ValueError('Bind a nonempty native PSF within the pseudopotential file budget: '+n)
    inspect_trajectory(root/'structures.traj',root)
    with Trajectory(root/'structures.traj','r') as frames:
        for a in frames:
            if name=='confine':
                from magus_confine import mesh
                mesh(a,plan['structure_type'])
                if set(a.arrays)-{'numbers','positions','tags'}:raise ValueError('Use unpolarized, unconstrained structures without per-atom overrides')
            if name in ext.cards.DEEPMD and set(a.arrays)-{'numbers','positions','tags','masses'}:raise ValueError('Use an elemental frozen graph without auxiliary charge, spin or atom parameters')
            if name=='castep' and (set(a.arrays)-{'numbers','positions','tags'} or 'castep_custom_species' in a.info):raise ValueError('Use elemental periodic CASTEP structures without custom species, isotope or magnetic-moment assignments')
            if (set(a.get_chemical_symbols())-set(plan['symbols']) or (a.pbc.any() if name=='gaussian' else not a.pbc.all()) or a.constraints):
                raise ValueError('Declare the elements and bind unconstrained boxed molecules for Gaussian or 3D periodic structures for the selected solid-state calculator')
    return cfg,plan


def bound_program(name,identity):
    path=Path(identity['path'])
    if not path.is_absolute() or not os.access(path,os.X_OK) or ext.digest(path)!=identity['sha256'] or path.stat().st_size!=identity['size']:
        raise ValueError('Registered '+name+' program changed; review its resource environment')
    return str(path)


def queue_inputs(root,name):
    ctrl=root.parent/'.studio/run.json'
    if ctrl.resolve(strict=True)!=ctrl or ctrl.stat().st_size>2*1024*1024:raise ValueError('Invalid scheduler invocation record')
    run=json.loads(ctrl.read_bytes());bound=run['bound_invocation'];v=bound['version'];exe=v['magus_programs'][ext.program_key(name)]
    if name in ('confine',*ext.cards.DEEPMD):
        owner=bound['owner'];setup=(run['engine']=='installation.check' and owner.get('kind')=='configuration' and owner.get('id') and 'activation_id' not in v)
        project=(run['engine']=='private.magus-calculate-external-'+name+('-cuda' if sys.argv[1]=='queue-cuda' else '') and owner.get('kind')=='magus-job' and owner.get('activation_id') and owner['activation_id']==v.get('activation_id'))
        if not (setup or project):raise ValueError('Use the reviewed resource configuration or the activation authorized for this project')
    if (run['resources']['gpus']!=int(sys.argv[1]=='queue-cuda') or v['tool_executable']!=str(Path(__file__).resolve()) or
            bound['argv']!=run['command'] or run['command'][1:]!=[str(Path(__file__).resolve()),*sys.argv[1:]] or
            not any(v['resolved_files'].get(k)==exe['path'] and h==exe['sha256'] for k,h in v['files'].items())):
        raise ValueError('External calculator differs from the reviewed queue invocation')
    return exe,{a['name']:a['sha256'] for a in run['snapshots']}


def run(root,name,mode,identity,inputs,device='cpu'):
    import numpy as np
    from ase.io.trajectory import Trajectory
    from magus.calculators import _load_calculator
    from magus.entrypoints.main import main as native
    from magus_cpu_output import identity as asset,inspect_trajectory
    _,plan=check_input(root,name,mode,inputs)
    if name in ext.cards.DEEPMD:plan['device']=device
    program=bound_program(name,identity)
    if any(ext.digest(root/n)!=h for n,h in inputs.items()):raise ValueError('External calculation inputs changed before launch')
    cls=_load_calculator(name); stage=plan['stage']
    # Only process/profile binding is supplied here. The scientific calculator and optimizers remain native.
    if name=='gaussian':
        import magus.calculators.gaussian as ga
        from ase.calculators.gaussian import Gaussian
        if ga.Gaussian is not Gaussian or 'PREFIX' in program:raise ValueError('Cannot bind the Gaussian program to ASE')
        def create(**settings):
            if settings.get('label')!='calc/gaussian':raise ValueError('Unexpected Gaussian input/output prefix')
            return Gaussian(**settings,command=shlex.quote(program)+' < PREFIX.com > PREFIX.log')
        ga.Gaussian=create
        os.environ['GAUSS_SCRDIR']=str(root/'gaussian-scratch');Path(os.environ['GAUSS_SCRDIR']).mkdir()
    elif name=='abacus':
        import magus.calculators.abacus as ab
        from ase.calculators.abacus import AbacusProfile
        def profile(setup):
            # One serial process inside this allocation; never use a launcher from YAML or PATH.
            folder=str(root/'inputFold'/stage);setup.update(pseudo_dir=folder,basis_dir=folder)
            try:return AbacusProfile(argv=[program])
            except TypeError:return AbacusProfile(command=shlex.quote(program))
        ab.build_profile=profile
    method='scf_' if mode=='scf' else 'relax_';calculate=getattr(cls,method);calls=[]
    def clean(self,frames,*args,**kwargs):
        batch=[]
        for a in frames:
            b=a.copy();b.calc=None
            for key in ('energy','forces','stress','enthalpy'):b.info.pop(key,None)
            if name=='mtp-noselect':
                for key in ('identification','energies','pstress'):b.info.pop(key,None)
            if name in ('castep','confine'):b.info.pop('relax_step',None)
            if name=='confine':
                for key in ('direct_gap','indirect_gap'):b.info.pop(key,None)
            batch.append(b)
        if name in ext.cards.DEEPMD:
            from magus_deepmd import run_frames
            out=run_frames(self,batch,calculate,plan,records)
        else:out=calculate(self,batch,*args,**kwargs)
        if len(out)!=len(batch) or any(not {'energy','forces','enthalpy'}<=a.info.keys() for a in out):
            raise ValueError('The native calculator did not return fresh labels for every input')
        calls.append(len(out));return out
    setattr(cls,method,clean)
    argv=ext.native_args(name,mode);sys.argv=['magus',*argv]
    if name in ext.cards.NAMES:
        import magus_external_card_runs as cards_run
        with cards_run.binding(root,plan,program,identity) as records:native()
        if len(records.frames)!=sum(calls):raise ValueError('Native frame input/output records are incomplete')
    else:native()
    out=root/'out.traj';count=inspect_trajectory(out,root,calculated=True)
    if calls!=[count]:raise ValueError('Missing or inconsistent native calculation batch')
    rows=[]
    with Trajectory(root/'structures.traj','r') as src,Trajectory(out,'r') as dst:
        for i,(a,b) in enumerate(zip(src,dst,strict=True)):
            if not np.array_equal(a.numbers,b.numbers) or not np.array_equal(a.pbc,b.pbc):raise ValueError('Unexpected atom order or boundary conditions')
            if mode=='scf':
                same=cards_run.same_periodic(a,b) if name in ext.cards.NAMES else (np.allclose(a.positions,b.positions,rtol=0,atol=1e-9) and np.allclose(a.cell,b.cell,rtol=0,atol=1e-9))
                if name=='mtp-noselect':same=same and np.allclose(a.cell,b.cell,rtol=1e-7,atol=1e-6)
                if not same:raise ValueError('The native single point changed the input geometry beyond the text precision')
            if name=='siesta' and not np.allclose(a.cell,b.cell,rtol=1e-7,atol=1e-6):raise ValueError('SIESTA changed the fixed cell')
            row={'frame':i,'formula':b.get_chemical_formula(),'energy_eV':float(b.info['energy']),'max_force_eV_A':float(np.linalg.norm(b.info['forces'],axis=1).max())}
            if mode=='relax' and name=='abacus':
                # The pinned plugin logs a warning but can return input geometry when no final STRU was readable.
                from ase.io import read
                archive=root/'calcFold'/stage/f'OUT.ABACUS-{i}'
                final=None
                for filename,fmt in [('STRU_ION_D','abacus'),('STRU_NOW.cif','cif')]:
                    p=archive/filename
                    if not p.is_file():continue
                    record=asset(p,root)
                    try:final=read(p,format=fmt)
                    except (ValueError,RuntimeError,OSError,IndexError):continue
                    row['final_geometry']={'name':p.relative_to(root).as_posix(),**record}
                    break
                if final is None or not np.array_equal(final.numbers,b.numbers) or not np.allclose(final.cell,b.cell,rtol=0,atol=1e-8) or not np.allclose(final.positions,b.positions,rtol=0,atol=1e-8):
                    raise ValueError('Native ABACUS relaxed geometry is missing or differs from its archived final structure')
            if name in ext.cards.NAMES:
                if name=='mtp-noselect':
                    from ase.units import GPa
                    stress=np.asarray(b.info['stress']);enthalpy=(row['energy_eV']+plan['pressure_GPa']*GPa*b.get_volume())/len(b)
                    if stress.shape!=(6,) or not np.isfinite(stress).all() or not np.isclose(b.info['enthalpy'],enthalpy,rtol=0,atol=5.1e-7):raise ValueError('MLIP stress or pressure enthalpy differs from the native CFG result')
                    row.update(records.frames[i],stress_eV_A3=stress.tolist())
                elif name in ext.cards.DEEPMD:
                    from magus_deepmd import check_frame
                    row.update(records.frames[i]);check_frame(plan,identity['deepmd'],row['deepmd'],i)
                    if not np.allclose(b.info['stress'],row['deepmd']['stress_eV_A3'],rtol=0,atol=2e-7) or not np.isclose(b.info['enthalpy'],row['deepmd']['enthalpy_eV_atom'],rtol=0,atol=1e-6):raise ValueError('Output trajectory differs from the recorded DeePMD endpoint')
                elif name=='confine':
                    from magus_confine import check_frame_identity
                    row.update(records.frames[i]);check_frame_identity(plan,identity['confine'],row['confine'])
                elif name=='castep':
                    row.update(records.frames[i]);used=row['castep']['pseudopotentials']
                    if set(used)!=set(b.get_chemical_symbols()) or any(h!=inputs[plan['pseudopotentials'][s]] for s,h in used.items()):raise ValueError('CASTEP species files differ from the frozen frame inputs')
                else:row['native_files']=records.frames[i]
                if not np.isfinite(b.info['enthalpy']):raise ValueError('Missing finite native enthalpy')
                row['enthalpy_eV_atom']=float(b.info['enthalpy'])
            rows.append(row)
    bound_program(name,identity)
    if any(ext.digest(root/n)!=h for n,h in inputs.items()):raise ValueError('External calculation inputs changed during execution')
    report={**plan,'argv':argv,'program':identity,'inputs':inputs,'frames':rows,'output':asset(out,root),'scope':'Native batch returned energy and forces; numerical accuracy and optimizer convergence not independently verified'}
    if name in ext.cards.NAMES:report['native_archive']=asset(root/ext.cards.ARCHIVE,root)
    if name=='mtp-noselect':
        if records.batch['input_model_sha256']!=inputs[plan['model']]:raise ValueError('The evaluated MTP differs from the frozen project potential')
        report['mlip_batch']=records.batch
    return report


def main():
    action=sys.argv[1];root=Path.cwd();queue=action in ('queue','queue-cuda')
    if action=='inspect':
        req=json.load(sys.stdin);root=Path(req['directory']).resolve();_,plan=check_input(root,req['backend'],req['mode'],req['names'])
        if req['backend'] in ext.cards.DEEPMD:
            from magus_deepmd import selected
            plan['device']=req['device'];selected(plan,json.loads(os.environ['AIMATTERLAB_MAGUS_PROGRAMS'])['dp']['deepmd'])
        print(json.dumps({'status':'passed','external_calculator':plan,'scientific_status':'not_run'}));return
    name,mode=sys.argv[2:4];ext.native_args(name,mode)
    if queue:
        verify_source()
        identity,inputs=queue_inputs(root,name)
    elif action in ('local','local-cuda'):
        identity=json.loads(os.environ['AIMATTERLAB_MAGUS_PROGRAMS'])[ext.program_key(name)]
        inputs={n:ext.digest(root/n) for n in ['config.yaml','structures.traj',*(p.relative_to(root).as_posix() for p in (root/'inputFold').glob('*/*') if p.is_file())]}
    else:raise ValueError('Unsupported external calculation action')
    cuda=action.endswith('-cuda')
    if cuda and name not in ext.cards.DEEPMD:raise ValueError('This calculator does not have a reviewed GPU operation')
    report=run(root,name,mode,identity,inputs,'cuda' if cuda else 'cpu')
    with (root/ext.REPORT).open('x') as f:json.dump(report,f,sort_keys=True,allow_nan=False)
    if queue:
        from magus_frames import NAME,write_frames
        from magus_cpu_output import identity as asset
        write_frames(root,'out.traj',report['output']['sha256'],len(report['frames']))
        receipt={'function':'calculate','argv':report['argv'],'source_commit':COMMIT,'native_exit_code':0,'status':'passed',
                 'output_validation':{'path':'out.traj','frames':len(report['frames']),'artifacts':{n:asset(root/n,root) for n in ('out.traj',NAME,ext.REPORT)}}}
        if name in ext.cards.NAMES:receipt['output_validation']['artifacts'][ext.cards.ARCHIVE]=report['native_archive']
        with (root/'magus-receipt.json').open('x') as f:json.dump(receipt,f,sort_keys=True,allow_nan=False)


if __name__=='__main__':main()
