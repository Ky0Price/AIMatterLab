"""Use fresh PW SCFs at saved final coordinates; also exercise rejection on copies of raw evidence."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

import numpy as np
import yaml
from ase.io import read,write
from ase.units import Ry,Bohr,create_units

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker/studio_worker/tools'))
import magus_qe_relax as bridge


def replay(root,destination,pw):
    report=json.loads((root/'qe-relax.json').read_bytes());stage=report['stage'];cfg=yaml.safe_load((root/'config.yaml').read_bytes());calc=root/'calcFold'/stage
    digest=hashlib.sha256(pw.read_bytes()).hexdigest();assert digest==report['program_sha256'];os.environ.update(AIMATTERLAB_QE_EXECUTABLE=str(pw),AIMATTERLAB_QE_SHA256=digest)
    native=read(root/'out.traj',':');result=[];units=create_units('2006');s=Ry/units['Ry'];length_scale=Bohr/units['Bohr']
    for i,(a,row) in enumerate(zip(native,report['frames'])):
        d=destination/f'scf-{i}';d.mkdir();raw=(calc/f'input.{i:03d}').read_text();prefix=raw.split('ATOMIC_POSITIONS (crystal)')[0].replace("calculation='relax'","calculation='scf'");prefix=re.sub(r'(?ms)^&IONS\s*\n.*?^/\s*\n&(?i:CELL)\s*\n.*?^/\s*\n','',prefix)
        (d/'pw.in').write_text(prefix+'ATOMIC_POSITIONS (angstrom)\n'+''.join(v+' '+' '.join(f'{x:.12f}' for x in p)+'\n' for v,p in zip(a.get_chemical_symbols(),a.positions)))
        for asset in report['potentials']:shutil.copyfile(calc/asset['name'],d/asset['name'])
        with (d/'pw.out').open('w') as stdout,(d/'pw.err').open('w') as stderr:subprocess.run([pw,'-in','pw.in'],cwd=d,stdout=stdout,stderr=stderr,env={**os.environ,'OMP_NUM_THREADS':'1','OPENBLAS_NUM_THREADS':'1'},timeout=45,check=True)
        text=(d/'pw.out').read_text();assert 'JOB DONE.' in text and text.count('convergence has been achieved')==1
        scf=read(d/'pw.out',format='espresso-out');comp={'frame':i,'energy_abs_eV':abs(scf.get_potential_energy()*s-a.info['energy']),'force_max_abs_eV_A':float(abs(scf.get_forces()*s/length_scale-a.info['forces']).max()),'stress_max_abs_eV_A3':float(abs(scf.get_stress()*s/length_scale**3+a.info['stress']).max())};result.append(comp)
        # Fresh electronic initialization differs from density extrapolation in a BFGS sequence.
        assert comp['energy_abs_eV']<2e-5 and comp['force_max_abs_eV_A']<3e-4 and comp['stress_max_abs_eV_A3']<3e-5,comp
    rejected={}
    for case in ('step_limit','missing_scf','wrong_terminal_geometry','stale_saved_geometry','all_step_forces'):
        with tempfile.TemporaryDirectory(prefix='aimlab-qe-relax-negative-') as d:
            copy=Path(d);out=copy/'calcFold'/stage;out.mkdir(parents=True);shutil.copytree(root/'inputFold',copy/'inputFold')
            for n in ('out.traj','structures.traj'):shutil.copyfile(root/n,copy/n)
            for item in calc.iterdir():
                if re.fullmatch(r'(?:input|output)\.\d{3}',item.name) or item.name in [p['name'] for p in report['potentials']]:shutil.copyfile(item,out/item.name)
            fn=out/'output.001';text=fn.read_text()
            if case=='step_limit':fn.write_text(text.replace('bfgs converged in','maximum number of steps reached in'))
            elif case=='missing_scf':fn.write_text(text.replace('convergence has been achieved','convergence NOT achieved',1))
            elif case=='wrong_terminal_geometry':
                prefix,coords=text.split('Begin final coordinates');fn.write_text(prefix+'Begin final coordinates'+re.sub(r'(\nSi\s+)\S+',r'\g<1>0.100000',coords,count=1))
            else:
                a=read(copy/'out.traj',':');s0=read(copy/'structures.traj',1)
                if case=='stale_saved_geometry':a[1].positions=s0.positions
                else:a[1].info['forces']=np.tile(a[1].info['forces'],(4,1))
                write(copy/'out.traj',a)
            try:bridge.observe(copy,cfg)
            except ValueError as e:rejected[case]=str(e)
            else:raise AssertionError('False pass: '+case)
    record={'pw_sha256':digest,'scf_at_saved_final_geometry':result,'rejected':rejected};(destination/'checks.json').write_text(json.dumps(record,indent=2));print(record)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('root',type=Path);p.add_argument('output',type=Path);p.add_argument('pw',type=Path);args=p.parse_args();args.output.mkdir(exist_ok=False);replay(args.root.resolve(),args.output.resolve(),args.pw.resolve())
