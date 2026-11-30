"""Verify returned queue assets without relying on an active queue or the original work directory."""
import argparse
import io
import json
import re
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
import hashlib
import sys

import numpy as np
from ase.io import read
from ase.stress import voigt_6_to_full_3x3_stress
from ase.units import Ry,Bohr,create_units
from pynep.calculate import NEP

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker'))
from studio_worker.tools.magus_frames import collected_training

H=lambda data:hashlib.sha256(data).hexdigest()


def distance(a,b):
    assert np.array_equal(a.numbers,b.numbers) and np.allclose(a.cell,b.cell,atol=7e-5,rtol=0)
    delta=(a.positions-b.positions)@np.linalg.inv(b.cell.array);return float(np.linalg.norm((delta-np.rint(delta))@b.cell.array,axis=1).max())


def check(evidence):
    e=json.loads(evidence.read_bytes());run=e['ended'];export=evidence.parent/'collected';direct=export.is_dir()
    if direct:assert json.loads((export/'collection.json').read_bytes())==e['collection']['manifest']
    sim=(export if direct else evidence.parent/run['id'])/'simulation';assets={v['name']:v for v in e['collection']['files']};data={}
    for name,asset in assets.items():
        if name.startswith('simulation/'):
            raw=(sim/name.removeprefix('simulation/')).read_bytes();assert H(raw)==asset['sha256'];data[name]=raw
    def actual(collection,record=run):
        return collected_training(record,collection,lambda rid,name:{'text':data[name].decode(),'sha256':H(data[name])})
    assert actual(e['collection'])==e['collection']['magus_training'];errors={}
    for key in ('qe-training-files.zip','final-generation.traj','qe-training.json','mlFold/ML/train.xyz'):
        changed=deepcopy(e['collection']);next(v for v in changed['files'] if v['name']=='simulation/'+key)['sha256']='0'*64
        try:actual(changed)
        except ValueError as ex:errors[key]=str(ex)
        else:raise AssertionError('False pass: '+key)
    ionic=run['command'][2]=='search-qe-relax-train-nep';endpoints=[]
    if ionic:
        for case in ('pw.scf','pw.relax','species.UPF','other_run','scf_recipe'):
            changed=deepcopy(run)
            if case=='other_run':changed['id']='0'*24
            elif case=='scf_recipe':changed['command'][2]='search-qe-train-nep'
            else:next(v for v in changed['snapshots'] if v['name']=='inputFold/QE/'+case)['sha256']='0'*64
            try:actual(e['collection'],changed)
            except ValueError as ex:errors[case]=str(ex)
            else:raise AssertionError('False pass: '+case)
    s=Ry/create_units('2006')['Ry'];l=Bohr/create_units('2006')['Bohr'];maxima={'added_energy_eV':0.,'added_force_eV_A':0.,'added_virial_eV':0.,'model_energy_eV':0.,'model_force_eV_A':0.};mismatch=0.;rounds=[]
    with ZipFile(io.BytesIO(data['simulation/qe-training-files.zip'])) as z,TemporaryDirectory(prefix='aimlab-qet-export-') as dest:
        index=json.loads(z.read('files.json'));assert set(z.namelist())==index.keys()|{'files.json'};assert all(H(z.read(k))==v for k,v in index.items());cfg={s['name']:s['sha256'] for s in run['snapshots']};assert index['config.yaml']==cfg['config.yaml'];q=json.loads(z.read('qe-training.json'));assert q==e['qe_training'];dataset=read(io.StringIO(data['simulation/mlFold/ML/train.xyz'].decode()),':',format='extxyz');start=q['seed_frames'];prior=None;older=None
        for r in q['rounds']:
            n=r['round'];folder=f'calcFold/QE/batch-{n:04d}/';frames=read(io.BytesIO(z.read(folder+'before.traj')),':',format='traj');ids=[a.info['identity'] for a in frames];refs={v['id']:v for v in r['references']}
            mode=r.get('reference_mode','scf');template='inputFold/QE/pw.'+mode;assert index[template]==cfg[template] and index['inputFold/ML/train.xyz']==q['seed_sha256']
            assert json.loads(z.read(folder+'added.json'))==r['added'];after=read(io.BytesIO(z.read(folder+'after.traj')),':',format='traj');returned={a.info['identity']:a for a in after};assert len(ids)==len(set(ids)) and set(refs)==set(returned) and len(refs)==r['returned']
            for ident,ref in refs.items():
                i=ids.index(ident);inp=folder+f'input.{i:03d}';out=folder+f'output.{i:03d}';assert index[inp]==ref['input_sha256'] and index[out]==ref['output_sha256'] and z.read(inp).startswith(z.read(template));text=z.read(out).decode();images=read(io.StringIO(text),':',format='espresso-out');assert text.count('JOB DONE.')==1 and 'convergence NOT achieved' not in text and len(images)==text.count('convergence has been achieved') and distance(frames[i],images[0])<1e-4 and distance(returned[ident],images[-1])<1e-4
                if mode=='relax':
                    matched=re.findall(r'bfgs converged in\s+(\d+) scf cycles? and\s+(\d+) bfgs steps?',text,re.I);assert len(matched)==1 and tuple(map(int,matched[0]))==(len(images),ref['bfgs_steps']) and ref['ionic_evaluations']==len(images) and 'End final coordinates' in text
                    moved=distance(frames[i],returned[ident]);assert abs(moved-ref['max_displacement_A'])<1e-7;endpoints.append({'generation':r['number'],'id':ident,'selected':ident in r['added'],'ionic_evaluations':len(images),'bfgs_steps':ref['bfgs_steps'],'max_displacement_A':moved})
                else:assert len(images)==1
            for ident in r['added']:
                i=ids.index(ident);name=folder+f'output.{i:03d}';assert index[name]==refs[ident]['output_sha256'];pw=read(io.StringIO(z.read(name).decode()),format='espresso-out');a=dataset[start];start+=1;assert distance(a,pw)<1e-4 and distance(a,returned[ident])<1e-5
                # Use the archived native pre-calculation cell (not QE's rounded printout) for V.
                for k,delta in [('added_energy_eV',a.get_potential_energy()-s*pw.get_potential_energy()),('added_force_eV_A',a.arrays['force']-s/l*pw.get_forces()),('added_virial_eV',a.info['virial']+a.get_volume()*voigt_6_to_full_3x3_stress(pw.get_stress())*s/l**3)]:maxima[k]=max(maxima[k],float(np.abs(delta).max()))
            assert start==r['dataset_frames'];model=Path(dest)/f'{n}.txt';model.write_bytes(z.read(f'mlFold/ML/training-{n:04d}/nep.txt'));assert H(model.read_bytes())==r['model_sha256'];rounds.append(start)
            if r['stage']=='generation':
                assert H(prior.read_bytes())==r['used_model_sha256'];pot=NEP(str(prior));stale=NEP(str(older)) if older else None
                for a in read(io.BytesIO(z.read(f"results/mlraw{r['number']}.traj")),':',format='traj'):
                    a.calc=pot;maxima['model_energy_eV']=max(maxima['model_energy_eV'],abs(float(a.get_potential_energy()-a.info['energy'])));maxima['model_force_eV_A']=max(maxima['model_force_eV_A'],float(abs(a.get_forces()-a.info['forces']).max()))
                    if stale:a.calc=stale;mismatch=max(mismatch,abs(float(a.get_potential_energy()-a.info['energy'])))
            older,prior=prior,model
        assert start==len(dataset) and max(maxima.values())<1e-5 and mismatch>1e-6,(maxima,mismatch)
    return {'job_id':e['submitted']['job_id'],'source':'collected files' if direct else 'historical compute copies matched by collection SHA256','dataset_frames':rounds,'ionic_references':endpoints,'max_errors':maxima,'older_model_max_energy_difference_eV':mismatch,'rejected':errors,'verified_archive_members':len(index)}

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('output',type=Path);p.add_argument('records',nargs='+',type=Path);o=p.parse_args();data=[check(f) for f in o.records];o.output.mkdir(exist_ok=False);(o.output/'report.json').write_text(json.dumps(data,indent=2));print(data)
