"""Check serialized DFTRelax labels against fresh PWscf at each selected training geometry."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

import numpy as np
from ase.io import read,write
from ase.stress import voigt_6_to_full_3x3_stress
from ase.units import Bohr,Ry,create_units
import yaml

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker/studio_worker/tools'))
import magus_qe_training as audit


def run(record,dest):
    ev=json.loads(record.read_bytes());r=ev['ended'];q=ev['qe_training'];root=Path(r['directory'])/'results';cfg=yaml.safe_load((root/'config.yaml').read_bytes());pw=r['magus_runtime']['qe'];assert audit.qe.sha(Path(pw['path']))==q['program_sha256']==pw['sha256'];os.environ.update(AIMATTERLAB_QE_EXECUTABLE=pw['path'],AIMATTERLAB_QE_SHA256=pw['sha256']);trained=r['output_validation']['training'];assert audit.observe(root,cfg,trained)==q and q['reference_correction']=='DFTRelax';dest.mkdir(exist_ok=False)
    units=create_units('2006');e=Ry/units['Ry'];l=Bohr/units['Bohr'];stage=cfg['MainCalculator']['jobPrefix'];ml=root/'mlFold'/trained['stage'];dataset=read(ml/'train.xyz',':',format='extxyz');idx=q['seed_frames'];rows=[]
    for batch in q['rounds']:
        directory=root/'calcFold'/stage/f"batch-{batch['round']:04d}";before=read(directory/'before.traj',':');index={a.info['identity']:i for i,a in enumerate(before)}
        for ident in batch['added']:
            frame=dataset[idx];idx+=1
            if batch['reference_mode']!='relax':continue
            n=index[ident];log=directory/f'output.{n:03d}';images=read(log,':',format='espresso-out');ref=next(x for x in batch['references'] if x['id']==ident);assert audit.qe.sha(log)==ref['output_sha256'] and audit.geometry(frame,images[-1],7e-5) and audit.geometry(images[0],before[n],7e-5)
            # Use the serialized training geometry, same cell, PP, basis, smearing and k grid in a fresh scratch directory.
            # MAGUS writes IONS and CELL ahead of the species and k grid; remove both for an independent SCF.
            original=(directory/f'input.{n:03d}').read_text();prefix=original.split('ATOMIC_POSITIONS (crystal)')[0];prefix=re.sub(r"calculation\s*=\s*'relax'","calculation='scf'",prefix);prefix=re.sub(r'(?ms)^&IONS\s*\n.*?^/\s*\n&CELL\s*\n.*?^/\s*\n','',prefix)
            w=dest/f"batch-{batch['round']}-frame-{n}";w.mkdir()
            for pot in q['potentials']:
                pp=directory/pot['name'];assert audit.qe.sha(pp)==pot['sha256'];shutil.copyfile(pp,w/pot['name'])
            (w/'pw.in').write_text(prefix+'ATOMIC_POSITIONS (angstrom)\n'+''.join(f'{s} '+' '.join(f'{x:.12f}' for x in xyz)+'\n' for s,xyz in zip(frame.get_chemical_symbols(),frame.positions)))
            with (w/'pw.out').open('w') as out,(w/'pw.err').open('w') as err:subprocess.run([pw['path'],'-in','pw.in'],stdin=subprocess.DEVNULL,stdout=out,stderr=err,cwd=w,timeout=40,check=True,env={**os.environ,'OMP_NUM_THREADS':'1','OPENBLAS_NUM_THREADS':'1'})
            out=(w/'pw.out').read_text();assert out.count('JOB DONE.')==1 and out.count('convergence has been achieved')==1
            a=read(w/'pw.out',format='espresso-out');delta=dict(id=ident,generation=batch['number'],max_displacement_A=ref['max_displacement_A'],energy_error_eV=abs(a.get_potential_energy()*e-frame.get_potential_energy()),force_error_eV_A=float(abs(a.get_forces()*e/l-frame.arrays['force']).max()),virial_error_eV=float(abs(a.get_volume()*e/l**3*voigt_6_to_full_3x3_stress(a.get_stress())+frame.info['virial']).max()));assert delta['energy_error_eV']<1e-4 and delta['force_error_eV_A']<1e-3 and delta['virial_error_eV']<.01,delta;rows.append(delta)
    assert idx==len(dataset) and rows
    negatives={}
    for case in ('unrelaxed_coordinates','first_ionic_cycle_forces','missing_bfgs_convergence','training_input_coordinates'):
        with TemporaryDirectory(prefix='qetr-edge-') as td:
            tmp=Path(td);shutil.copytree(root,tmp,dirs_exist_ok=True,ignore=shutil.ignore_patterns('tmp'));g=q['rounds'][1];ident=g['added'][0];folder=tmp/'calcFold'/stage/'batch-0002';b=read(folder/'before.traj',':');i=next(j for j,a in enumerate(b) if a.info['identity']==ident);outfile=folder/f'output.{i:03d}';imgs=read(outfile,':',format='espresso-out');path=folder/'after.traj';after=read(path,':');a=next(a for a in after if a.info['identity']==ident)
            if case=='missing_bfgs_convergence':outfile.write_text(outfile.read_text().replace('bfgs converged in','bfgs stopped in'))
            elif case=='training_input_coordinates':
                p=tmp/'mlFold'/trained['stage']/'train.xyz';lines=p.read_text().splitlines(keepends=True);offset=0
                for _ in range(q['rounds'][0]['dataset_frames']):offset+=2+int(lines[offset]);
                for j,pos in enumerate(b[i].positions):
                    words=lines[offset+2+j].split();words[1:4]=[f'{v:.10e}' for v in pos];lines[offset+2+j]=' '.join(words)+'\n'
                p.write_text(''.join(lines))
            else:
                if case=='unrelaxed_coordinates':a.positions=b[i].positions
                else:a.info['forces']=imgs[0].get_forces()*e/l
                write(path,after)
            try:audit.observe(tmp,cfg,trained)
            except ValueError as err:negatives[case]=str(err)
            else:raise AssertionError('False acceptance: '+case)
    report={'run_id':r['id'],'fresh_scf':rows,'rejected':negatives};(dest/'report.json').write_text(json.dumps(report,indent=2));print(report)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('record',type=Path);p.add_argument('output',type=Path);o=p.parse_args();run(o.record,o.output)
