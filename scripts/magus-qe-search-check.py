"""Re-evaluate generation winners directly with PWscf and try inconsistent search records on disposable copies."""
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
from ase.io import read,write
from ase.units import GPa,Bohr,Ry,create_units
import yaml

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker/studio_worker/tools'))
import magus_qe_search as search


def run(root,dest):
    report=json.loads((root/search.REPORT).read_bytes());cfg=yaml.safe_load((root/'config.yaml').read_bytes());stage=report['stage'];prog=Path(report['program']);assert search.qe.sha(prog)==report['program_sha256'];os.environ.update(AIMATTERLAB_QE_EXECUTABLE=str(prog),AIMATTERLAB_QE_SHA256=report['program_sha256']);assert search.observe(root,cfg)==report
    known={c['id']:(g['generation'],c['index']) for g in report['generations'] for c in g['candidates']};results=[];units=create_units('2006');s=Ry/units['Ry'];l=Bohr/units['Bohr']
    for g in report['generations']:
        gen=g['generation'];a=min(read(root/f'results/good{gen}.traj',':'),key=lambda a:a.info['enthalpy']);id_=a.info['identity'];birth,index=known[id_];folder=root/'calcFold'/stage/f'gen{birth}';inp=(folder/f'input.{index:03d}').read_text().split('ATOMIC_POSITIONS (crystal)')[0];inp=re.sub(r"calculation\s*=\s*'relax'","calculation='scf'",inp);inp=re.sub(r'(?ms)^&IONS\s*\n.*?^/\s*\n&(?i:CELL)\s*\n.*?^/\s*\n','',inp);w=dest/f'gen{gen}';w.mkdir();(w/'pw.in').write_text(inp+'ATOMIC_POSITIONS (angstrom)\n'+''.join(symbol+' '+' '.join(f'{x:.12f}' for x in pos)+'\n' for symbol,pos in zip(a.get_chemical_symbols(),a.positions)))
        for p in report['potentials']:shutil.copyfile(folder/p['name'],w/p['name'])
        with (w/'pw.out').open('w') as out,(w/'pw.err').open('w') as err:subprocess.run([prog,'-in','pw.in'],stdout=out,stderr=err,env={**os.environ,'OMP_NUM_THREADS':'1','OPENBLAS_NUM_THREADS':'1'},cwd=w,timeout=40,check=True)
        log=(w/'pw.out').read_text();assert 'JOB DONE.' in log and 'convergence has been achieved' in log
        scf=read(w/'pw.out',format='espresso-out');energy=s*scf.get_potential_energy();delta={'generation':gen,'id':id_,'energy_abs_eV':abs(energy-a.info['energy']),'force_abs_eV_A':float(abs(s/l*scf.get_forces()-a.info['forces']).max()),'stress_abs_eV_A3':float(abs(s/l**3*scf.get_stress()+a.info['stress']).max()),'enthalpy_abs_eV_atom':abs((energy+report['pressure_GPa']*GPa*a.get_volume())/len(a)-a.info['enthalpy'])};results.append(delta)
        assert delta['energy_abs_eV']<1e-4 and delta['force_abs_eV_A']<.001 and delta['stress_abs_eV_A3']<1e-4,delta
    negatives={}
    for case in ('swapped_generation_output','changed_selected_geometry','wrong_best','unknown_parent','changed_raw_enthalpy'):
        with tempfile.TemporaryDirectory(prefix='aimlab-qes-reject-') as tmp:
            tmp=Path(tmp);shutil.copytree(root/'inputFold',tmp/'inputFold');shutil.copytree(root/'results',tmp/'results');shutil.copytree(root/'calcFold',tmp/'calcFold',ignore=shutil.ignore_patterns('tmp'));shutil.copyfile(root/'config.yaml',tmp/'config.yaml')
            if case=='swapped_generation_output':shutil.copyfile(tmp/'calcFold'/stage/'gen1/output.000',tmp/'calcFold'/stage/'gen2/output.000')
            elif case=='wrong_best':
                path=tmp/'results/best.traj';frames=read(path,':');frames[-1]=max(read(tmp/'results/good2.traj',':'),key=lambda a:a.info['enthalpy']);write(path,frames)
            else:
                path=tmp/'results'/({'changed_selected_geometry':'gen2.traj','unknown_parent':'init2.traj','changed_raw_enthalpy':'raw2.traj'}[case]);frames=read(path,':')
                if case=='changed_selected_geometry':frames[0].positions[0,0]+=.1
                elif case=='unknown_parent':frames[0].info['parents']=['unrelated-candidate']
                else:frames[0].info['enthalpy']+=.1
                write(path,frames)
            try:search.observe(tmp,cfg)
            except ValueError as exc:negatives[case]=str(exc)
            else:raise AssertionError('False pass: '+case)
    result={'pw_sha256':search.qe.sha(prog),'independent_scf':results,'rejected':negatives};(dest/'report.json').write_text(json.dumps(result,indent=2));print(result)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('root',type=Path);p.add_argument('output',type=Path);args=p.parse_args();args.output.mkdir(exist_ok=False);run(args.root.resolve(),args.output.resolve())
