"""Fit a real compact radial GAP to smooth-cutoff argon LJ energy/force labels, outside MAGUS."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import numpy as np
from ase import Atoms
from ase.calculators.lj import LennardJones
from ase.io import write


def train(root,trainer):
    root.mkdir(exist_ok=False);frames=[];distances=np.linspace(2.99,8.28,59)
    for r in distances:
        a=Atoms('Ar2',positions=[[5,5,5],[5+r,5,5]],cell=[25]*3,pbc=True);a.calc=LennardJones(sigma=3.4,epsilon=.0103,rc=8.5,ro=7.5,smooth=True);a.info['ref_energy']=a.get_potential_energy();a.arrays['ref_force']=a.get_forces();a.calc=None;frames.append(a)
    write(root/'train.xyz',frames,format='extxyz');args=[str(trainer),'at_file=train.xyz','gp_file=radial.xml','energy_parameter_name=ref_energy','force_parameter_name=ref_force','default_sigma={0.00001 0.0001 0.01 0.01}','e0={18:0.0}','gap={distance_2b cutoff=8.5 cutoff_transition_width=1.0 covariance_type=ard_se delta=0.1 theta_uniform=0.45 sparse_method=uniform n_sparse=36 add_species=T}','sparse_jitter=1e-10','sparse_separate_file=F','do_copy_at_file=F','rnd_seed=813'];env={**os.environ,'OMP_NUM_THREADS':'1','OPENBLAS_NUM_THREADS':'1'}
    with (root/'fit.log').open('wb') as log:r=subprocess.run(args,cwd=root,env=env,stdout=log,stderr=subprocess.STDOUT,timeout=45)
    if r.returncode or not (root/'radial.xml').is_file():raise RuntimeError(f'gap_fit returned {r.returncode}; inspect {root}/fit.log')
    sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest();record={'argv':args,'trainer_sha256':sha(trainer),'training_sha256':sha(root/'train.xyz'),'model_sha256':sha(root/'radial.xml'),'log_sha256':sha(root/'fit.log'),'n_frames':len(frames),'training_distances_A':distances.tolist(),'reference':'ASE LennardJones, Ar; epsilon=.0103 eV, sigma=3.4 A, smooth cutoff ro=7.5, rc=8.5 A','seed':813};(root/'fit.json').write_text(json.dumps(record,indent=2));print({k:v for k,v in record.items() if k not in ('argv','training_distances_A')})

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('output',type=Path);p.add_argument('--trainer',type=Path,required=True);o=p.parse_args();train(o.output,o.trainer)
