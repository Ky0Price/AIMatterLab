"""Replay real QE→NEP records; change disposable copies to test false-positive cases."""
import argparse
import json
import os
import re
import shutil
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import yaml
from ase.io import read
from pynep.calculate import NEP

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker/studio_worker/tools'))
import magus_qe_training as audit


def run(record,output):
    evidence=json.loads(record.read_bytes());run=evidence['ended'];root=Path(run['directory'])/'results';runtime=run['magus_runtime'];os.environ.update(AIMATTERLAB_QE_EXECUTABLE=runtime['qe']['path'],AIMATTERLAB_QE_SHA256=runtime['qe']['sha256']);trained=run['output_validation']['training'];cfg=yaml.safe_load((root/'config.yaml').read_bytes());assert audit.observe(root,cfg,trained)==evidence['qe_training'];qe=root/'calcFold'/cfg['MainCalculator']['jobPrefix'];ml=root/'mlFold'/trained['stage'];counters={};delta={}
    frames=read(root/'results/mlraw2.traj',':');
    for name,model in [('correct',ml/'training-0002/nep.txt'),('stale',ml/'training-0001/nep.txt')]:
        pot=NEP(str(model));energies=[];forces=[]
        for a in frames:
            a.calc=pot;energies.append(abs(a.get_potential_energy()-a.info['energy']));forces.append(float(np.max(abs(a.get_forces()-a.info['forces']))))
        delta[name]={'max_energy_diff_eV':max(energies),'max_force_component_diff_eV_A':max(forces)}
    assert delta['correct']['max_energy_diff_eV']<1e-6 and delta['correct']['max_force_component_diff_eV_A']<1e-6 and delta['stale']['max_energy_diff_eV']>1e-6
    for case in ('reverse_training_virial','swap_pw_output','misattribute_selection','stale_relaxation_model'):
        with TemporaryDirectory(prefix='aimlab-qet-negative-') as temp:
            tmp=Path(temp);shutil.copytree(root/'inputFold',tmp/'inputFold');shutil.copytree(qe,tmp/qe.relative_to(root),ignore=shutil.ignore_patterns('tmp'));shutil.copytree(ml,tmp/ml.relative_to(root));shutil.copytree(root/'results',tmp/'results');shutil.copyfile(root/'config.yaml',tmp/'config.yaml');q=tmp/qe.relative_to(root);m=tmp/ml.relative_to(root)
            if case=='reverse_training_virial':
                p=m/'train.xyz';seed=tmp/'inputFold'/trained['stage']/'train.xyz';prefix=seed.read_bytes();data=p.read_bytes();body=data[len(prefix):];rev,n=re.subn(rb'virial="([^"]+)"',lambda x:b'virial="'+b' '.join(str(-float(v)).encode() for v in x[1].split())+b'"',body,count=1);assert n==1;p.write_bytes(prefix+rev)
            elif case=='swap_pw_output':shutil.copyfile(q/'batch-0001/output.000',q/'batch-0002/output.000')
            elif case=='misattribute_selection':(q/'batch-0002/added.json').write_text('["unrelated-id"]')
            else:
                p=m/'relax-2.json';v=json.loads(p.read_bytes());v['sha256']=audit.qe.sha(m/'training-0001/nep.txt');p.write_text(json.dumps(v))
            try:audit.observe(tmp,cfg,trained)
            except ValueError as exc:counters[case]=str(exc)
            else:raise AssertionError('Unexpected success: '+case)
    data={'run_id':run['id'],'recomputed_generation':2,'frames':len(frames),'models':delta,'rejected':counters};output.mkdir(exist_ok=False);(output/'report.json').write_text(json.dumps(data,indent=2));print(data)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('record',type=Path);p.add_argument('output',type=Path);o=p.parse_args();run(o.record,o.output)
