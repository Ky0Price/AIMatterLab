"""Run the fixed MAGUS DFTScf or DFTRelax learning loop, preserving each reference batch and model.

PW prints compression-positive stress. PyNEP's dump_nep expects ASE tensile stress
and writes virial=-V*stress. Convert only a copy destined for the training set.
"""
import json
import os
from pathlib import Path
import shlex
import sys

import numpy as np
from ase.io import read,write
from ase.units import Bohr,Ry,create_units
import yaml

if __package__:
    from . import magus_qe as qe,magus_training as training
else:
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    import magus_qe as qe,magus_training as training

REPORT='qe-training.json'


def training_copy(atoms):
    result=atoms.copy();stress=np.asarray(atoms.info['stress'])
    if stress.shape!=(6,) or not np.isfinite(stress).all():raise ValueError('Missing native six-component PW stress')
    result.info['stress']=-stress
    return result


def main():
    from magus.calculators.espresso import EspressoCalculator
    from magus.calculators.nep import PyNEPCalculator
    pw,_=qe.program();root=Path.cwd();cfg=yaml.safe_load((root/'config.yaml').read_bytes());epochs=cfg['MLCalculator'].get('initTimes',2)
    native_scf=EspressoCalculator.scf_;native_serial=EspressoCalculator.scf_serial
    native_append=PyNEPCalculator.updatedataset;native_relax=PyNEPCalculator.relax_
    batch=0;gen=0;batch_dir=None
    def batch_call(calc,frames,native,*args,**kwargs):
        nonlocal batch,batch_dir
        batch+=1;old=calc.calc_dir;batch_dir=Path(old)/f'batch-{batch:04d}';batch_dir.mkdir();calc.calc_dir=str(batch_dir)
        calc.espresso_setup['exe_cmd']=shlex.quote(str(pw))+' < input > output'
        try:return native(calc,frames,*args,**kwargs)
        finally:calc.calc_dir=old
    def scf(calc,frames):return batch_call(calc,frames,native_scf)
    def capture(calc,frames,native):
        write('before.traj',frames);returned=native(calc,frames);write('after.traj',returned);return returned
    def serial(calc,frames):return capture(calc,frames,native_serial)
    if cfg.get('DFTRelax'):
        from magus_qe_training_relax import terminal_reader
        reference_relax=EspressoCalculator.relax_;reference_serial=EspressoCalculator.relax_serial
        def ionic(calc,frames,*args,**kwargs):
            if any(a.constraints or not a.pbc.all() for a in frames):raise ValueError('QE fixed-cell reference relaxation requires unconstrained periodic candidates')
            with terminal_reader():return batch_call(calc,frames,reference_relax,*args,**kwargs)
        def ionic_serial(calc,frames):return capture(calc,frames,reference_serial)
        EspressoCalculator.relax_=ionic;EspressoCalculator.relax_serial=ionic_serial
    def append(calc,frames):
        if batch_dir is None:raise ValueError('No PW batch for training update')
        ids=[a.info['identity'] for a in frames]
        with (batch_dir/'added.json').open('x') as f:json.dump(ids,f)
        return native_append(calc,[training_copy(a) for a in frames])
    def relax(calc,frames,*args,**kwargs):
        nonlocal gen
        gen+=1;archive=Path(calc.ml_dir)/f'training-{epochs+gen-1:04d}'/'nep.txt'
        prior=qe.sha(archive) if archive.exists() else qe.sha(root/'inputFold'/calc.job_prefix/'nep.txt')
        if qe.sha(Path(calc.ml_dir)/'nep.txt')!=prior:raise ValueError('Training model changed before relaxation')
        with (Path(calc.ml_dir)/f'relax-{gen}.json').open('x') as f:json.dump({'sha256':prior,'generation':gen},f)
        return native_relax(calc,frames,*args,**kwargs)
    EspressoCalculator.scf_=scf;EspressoCalculator.scf_serial=serial;PyNEPCalculator.updatedataset=append;PyNEPCalculator.relax_=relax
    try:training.main(save_models=True)
    finally:
        EspressoCalculator.scf_=native_scf;EspressoCalculator.scf_serial=native_serial;PyNEPCalculator.updatedataset=native_append;PyNEPCalculator.relax_=native_relax
        if cfg.get('DFTRelax'):EspressoCalculator.relax_=reference_relax;EspressoCalculator.relax_serial=reference_serial


def geometry(a,b,tol):
    if not np.array_equal(a.numbers,b.numbers) or not np.allclose(a.cell,b.cell,rtol=0,atol=tol):return False
    delta=(a.positions-b.positions)@np.linalg.inv(b.cell.array)
    return np.max(abs((delta-np.rint(delta))@b.cell.array))<=tol


def compare_labels(a,b,stress,*,tol):
    if not geometry(a,b,tol) or not np.allclose(a.info['energy'],b.info['energy'],rtol=0,atol=tol) or not np.allclose(a.info['forces'],b.info['forces'],rtol=0,atol=tol) or not np.allclose(a.info['stress'],stress,atol=tol,rtol=0):raise ValueError('Reference geometry, energy, forces or stress do not match')


def observe(root,cfg,trained):
    from pynep.io import Proc_block
    from pynep.calculate import NEP
    from ase.stress import full_3x3_to_voigt_6_stress
    import re,hashlib
    if __package__:from .magus_cpu_output import publish
    else:from magus_cpu_output import publish
    ionic=bool(cfg.get('DFTRelax'));epochs=cfg['MLCalculator'].get('initTimes',2)
    binding=qe.inputs(root,cfg,'relax' if ionic else 'scf',search=True);stage=binding['stage'];ml=trained['stage'];work=root/'mlFold'/ml
    templates={mode:(root/'inputFold'/stage/('pw.'+mode)).read_bytes() for mode in (('scf','relax') if epochs else ('relax',))} if ionic else {'scf':(root/'inputFold'/stage/'pw.scf').read_bytes()}
    if ionic:
        if __package__:from .magus_qe_training_relax import terminal_reference
        else:from magus_qe_training_relax import terminal_reference
    seed=root/'inputFold'/ml/'train.xyz';records=[];count=training.labeled_frames(seed,cfg['symbols']);units=create_units('2006');e=Ry/units['Ry'];l=Bohr/units['Bohr'];train_path=work/'train.xyz';digest=hashlib.sha256();seed_sha=qe.sha(seed)
    with train_path.open('rb') as stream:
        prefix=stream.read(seed.stat().st_size);digest.update(prefix)
        if digest.hexdigest()!=seed_sha:raise ValueError('Native training did not preserve the bound seed dataset')
        for idx in range(1,trained['rounds']+1):
            mode='relax' if ionic and idx>epochs else 'scf';template=templates[mode]
            folder=root/'calcFold'/stage/f'batch-{idx:04d}';model_dir=work/f'training-{idx:04d}';receipt=json.loads((model_dir/'receipt.json').read_bytes());model_sha=qe.sha(model_dir/'nep.txt');selection=json.loads((folder/'added.json').read_bytes());lookup={};sources={}
            if not isinstance(selection,list) or len(set(selection))!=len(selection):raise ValueError('Ambiguous native training selection')
            for p in binding['potentials']:
                if qe.sha(folder/p['name'])!=p['sha256']:raise ValueError('Reference batch used a different UPF')
            for i,a in enumerate(read(folder/'before.traj',':')):
                ident=a.info['identity'];inp=folder/f'input.{i:03d}';out=folder/f'output.{i:03d}'
                if ident in sources or not inp.read_bytes().startswith(template) or not geometry(a,read(inp,format='espresso-in'),7e-5):raise ValueError('PW input differs from selected candidate')
                sources[ident]=(a,inp,out)
            for a in read(folder/'after.traj',':'):
                ident=a.info['identity'];src,inp,out=sources[ident];out_sha=qe.sha(out,64*1024*1024);text=out.read_text();images=read(out,index=':',format='espresso-out')
                if mode=='relax':
                    if ident in lookup:raise ValueError('Duplicate ionic reference identity')
                    terminal=terminal_reference(src,a,images,text,cfg['MainCalculator'].get('pressure',0.),geometry)
                    lookup[ident]=(a,{'id':ident,'input_sha256':qe.sha(inp),'output_sha256':out_sha,'energy_eV':a.info['energy'],'added':ident in selection,**terminal});continue
                if ident in lookup or len(images)!=1 or len(re.findall(r'(?m)^\s*!\s+total energy\s+=',text))!=1 or 'JOB DONE.' not in text or 'convergence has been achieved' not in text or 'convergence NOT achieved' in text:raise ValueError('Incomplete or ambiguous PW reference')
                ref=images[0];en=ref.get_potential_energy()*e;forces=ref.get_forces()*e/l;stress=-ref.get_stress()*e/l**3
                if not geometry(src,a,1e-8) or not geometry(ref,a,7e-5) or abs(en-a.info['energy'])>1e-7 or not np.allclose(a.info['forces'],forces,rtol=0,atol=1e-7) or not np.allclose(a.info['stress'],stress,rtol=0,atol=1e-7):raise ValueError('Native reference differs from independent PW reader')
                lookup[ident]=(a,{'id':ident,'input_sha256':qe.sha(inp),'output_sha256':out_sha,'energy_eV':en,'added':ident in selection})
            for ident in selection:
                if ident not in lookup:raise ValueError('A new training label has no PW reference')
                a=lookup[ident][0];lines=[stream.readline(65537) for _ in range(len(a)+2)];raw=b''.join(lines);digest.update(raw);stored=Proc_block(raw.decode().splitlines(keepends=True));stress=-full_3x3_to_voigt_6_stress(stored.info['stress'])
                # The pinned decoder converts labels to float32. Scale the energy tolerance to its precision.
                if not np.isclose(stored.info['energy'],a.info['energy'],atol=2e-6,rtol=7e-8) or not geometry(a,stored,5e-6) or not np.allclose(a.info['forces'],stored.info['forces'],atol=2e-6,rtol=1e-7) or not np.allclose(a.info['stress'],stress,rtol=1e-6,atol=1e-7):raise ValueError('Serialized NEP training labels or virial sign differ from PW')
            count+=len(selection)
            if stream.tell()!=receipt['training_bytes'] or digest.hexdigest()!=receipt['inputs']['train.xyz'] or receipt['model_sha256']!=model_sha or receipt['labeled_frames']!=count:raise ValueError('Round dataset or model does not match trainer inputs and output')
            row={'round':idx,'stage':'initial_pool' if idx<=epochs else 'generation','number':idx if idx<=epochs else idx-epochs,'requested':len(sources),'returned':len(lookup),'not_returned':sorted(sources.keys()-lookup.keys()),'references':[v[1] for v in lookup.values()],'added':selection,'dataset_frames':count,'dataset_sha256':digest.hexdigest(),'model_sha256':model_sha}
            if ionic:row['reference_mode']=mode
            if idx>epochs:
                gen=idx-epochs;model=work/f'training-{idx-1:04d}'/'nep.txt' if idx>1 else root/'inputFold'/ml/'nep.txt';used=json.loads((work/f'relax-{gen}.json').read_bytes());used_sha=qe.sha(model)
                if used!={'sha256':used_sha,'generation':gen}:raise ValueError('ML relaxation used a stale potential')
                from ase.build.tools import niggli_reduce
                survivors={a.info['identity']:a for a in read(root/'results'/f'mlgen{gen}.traj',':')}
                for ident,(src,_,_) in sources.items():
                    if ident not in survivors:raise ValueError('PW candidate not present in the ML population')
                    candidate=survivors[ident].copy();niggli_reduce(candidate)
                    if not geometry(src,candidate,1e-8):raise ValueError('PW input is not the ML-selected geometry')
                calc=NEP(str(model));frames=read(root/'results'/f'mlraw{gen}.traj',':')
                for a in frames:
                    a.calc=calc
                    if not np.isclose(a.get_potential_energy(),a.info['energy'],rtol=1e-8,atol=1e-6) or not np.allclose(a.get_forces(),a.info['forces'],rtol=1e-7,atol=1e-6) or not np.allclose(a.get_stress(),a.info['stress'],rtol=1e-7,atol=1e-6):raise ValueError('ML-relaxed frames do not reproduce with the previous training round model')
                for a in read(root/'results'/f'gen{gen}.traj',':'):
                    if a.info['identity'] not in lookup:raise ValueError('Selected structure has no current PW reference')
                    b=lookup[a.info['identity']][0];compare_labels(a,b,b.info['stress'],tol=1e-8)
                row.update(used_model_sha256=used_sha,ml_frames=len(frames))
            records.append(row)
        if stream.read(1) or count!=trained['labeled_frames']:raise ValueError('Unattributed configurations in the final training dataset')
    report={'mode':'qe-training','program_sha256':binding['program_sha256'],'trainer_sha256':trained['trainer_sha256'],'template_sha256':binding['template_sha256'],'potentials':binding['potentials'],'seed_sha256':seed_sha,'seed_frames':training.labeled_frames(seed,cfg['symbols']),'rounds':records,'model_sha256':trained['model_sha256'],'independent_test_set':False}
    if ionic:report.update(reference_correction='DFTRelax',template_hashes={k:hashlib.sha256(v).hexdigest() for k,v in templates.items()})
    publish(root/REPORT,json.dumps(report,allow_nan=False,sort_keys=True).encode());return report

if __name__=='__main__':main()
