"""Real variable-composition molecular generation. Reconstruct H2O and CO2 without using the product's graph matcher."""
import argparse
from collections import Counter
from hashlib import sha256
import importlib.util
import json
from pathlib import Path
import sys
import time

import yaml
from ase.build import molecule
from ase.io import read,write

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker'))
from studio_worker.compute.service import Service
from studio_worker.infrastructure.util import atomic_json
from studio_worker.transport.routes import dispatch

spec=importlib.util.spec_from_file_location('molecular_checks',Path(__file__).with_name('magus-molecular-generate-smoke.py'));checks=importlib.util.module_from_spec(spec);spec.loader.exec_module(checks)


def verify(r,col,case,cfg,allowed):
    root=Path(r['directory'])/'results';q=r['output_validation']['molecular_geometry'];hashes={a['name']:a['sha256'] for a in col['artifacts'] if a['hash_status']=='snapshot'}
    assert set(hashes)=={'molecular-geometry.json',*q['files']} and all(sha256((root/n).read_bytes()).hexdigest()==h for n,h in hashes.items())
    assert all(q['files'][n]['sha256']==h for n,h in hashes.items() if n in q['files']) and q['formula_type']=='var' and q['formula_matrix']==cfg['formula']
    raw_pool=[list(map(int,line.split())) for line in (root/q['pool']).read_text().splitlines() if line.strip()];assert raw_pool==allowed and q['pool_size']==len(raw_pool)
    mul=lambda u:[sum(v*row[i] for v,row in zip(u,cfg['formula'])) for i in range(2)];hist=Counter();all_rows=[]
    for atoms,f in zip(read(root/'gen.traj',':'),q['frames'],strict=True):
        # Here the known block elements give an independent stoichiometric solution; verify the actual internal geometry too.
        k=atoms.symbols.count('H')//2;l=atoms.symbols.count('C');assert len(atoms)==3*(k+l) and atoms.symbols.count('O')==k+2*l;measured=checks.measurements(atoms,[k,l]);ids=[i for i,row in enumerate(raw_pool,1) if mul(row)==[k,l]];unique=set(tuple(raw_pool[i-1]) for i in ids);assert ids and f['verified'] and f['counts']==f['expected_counts']==[k,l] and f['unit_counts']==(list(next(iter(unique))) if len(unique)==1 else None)
        assert ids==f['pool_rows_preview'] and len(ids)==f['compatible_pool_rows'] and len(unique)==f['compatible_unit_vectors'];assert measured['max_bond_error_A']<1e-5 and measured['max_angle_error_deg']<.001 and abs(measured['min_contact_A']-f['closest_distinct_block_A'])<1e-8;hist[(k,l)]+=1;all_rows.append({'counts':[k,l],'native_units_label':atoms.info.get('units_formula'),'matching_rows':ids,**measured})
    assert q['observed_compositions']==[{'counts':list(k),'frames':n} for k,n in sorted(hist.items())]
    if case=='ambiguous':assert set(hist)=={(2,2)} and all(f['unit_counts'] is None for f in q['frames'])
    else:assert set(hist)=={tuple(mul(row)) for row in allowed},hist
    return {'id':r['id'],'pool':raw_pool,'histogram':q['observed_compositions'],'frames':all_rows}


def main(args):
    w=args.out/'inputs';w.mkdir();svc=Service(args.out/'worker',schedule=False);cases={};negative={}
    try:
        d=json.loads(args.declaration.read_text(encoding='utf-8-sig'));env=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'Variable molecular generation','python':sys.executable,'source_root':str(args.repo),'magus_source':{k:d[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id'];svc.register_project({'id':'molvar','name':'Variable crystal compositions','policy':{'engines':['magus.generate'],'environments':[env],'input_roots':[str(w)],'max_seconds':160}});names=['blocks/block-1.xyz','blocks/block-2.xyz'];assets={}
        for name,formula in zip(names,['H2O','CO2']):
            path=w/(formula+'.xyz');write(path,molecule(formula),format='xyz');assets[name]=str(path)
        base={'structureType':'bulk','molMode':True,'formulaType':'var','inputMols':names,'symbols':['H','C','O'],'spacegroup':[1],'minVolume':370,'maxVolume':530,'distanceMatrix':[[2.25]*3 for _ in range(3)]}
        for case in ('listed','default','ambiguous'):
            folder=args.out/case;folder.mkdir();explicit=case!='default';n=6 if case=='ambiguous' else 24;params={'number':n,'workers':1 if case=='default' else 2}
            if params['workers']>1:params['chunk_size']=3
            cfg={**base,'full_ele':case=='default'}
            if case=='listed':cfg.update(formula=[[1,1],[0,1]],min_n_atoms=6,max_n_atoms=12);allowed=[[0,2],[1,0],[1,1],[2,0]]
            elif case=='default':cfg.update(formula=[[1,0],[0,1]],min_n_atoms=9,max_n_atoms=12,min_n_formula=[1,1],max_n_formula=[2,2]);allowed=[[1,2],[2,1],[2,2]]
            else:cfg.update(formula=[[1,0],[0,1],[1,1]],min_n_atoms=12,max_n_atoms=12);allowed=[[2,2,0],[1,1,1],[0,0,2]]
            ins=dict(assets);path=w/(case+'.yaml');path.write_text(yaml.safe_dump(cfg));ins['config.yaml']=str(path)
            if explicit:
                p=w/(case+'.pool');p.write_text(''.join(' '.join(map(str,row))+'\n' for row in allowed));ins['formula-pool.txt']=str(p)
            job={'engine':'magus.generate','project_id':'molvar','environment_id':env,'idempotency_key':'mol-'+case,'gpu':0,'max_seconds':160,'parameters':params,'inputs':ins};draft=svc.prepare(job);rid=draft['id'];ready=svc.validate(rid);atomic_json(folder/'draft.json',ready);assert ready['status']=='ready',ready['validation'];dispatch(svc,'POST','/api/run/submit',{'run_id':rid});end=time.monotonic()+170
            while time.monotonic()<end:
                svc.tick();r=svc.store.run(rid)
                if r['status'] in ('succeeded','failed','cancelled'):break
                time.sleep(.3)
            atomic_json(folder/'run.json',r);assert r['status']=='succeeded',(rid,r.get('error'),r.get('output_validation'));q=r['output_validation']['molecular_geometry'];col=svc.collect(rid,['molecular-geometry.json',*q['files']]);atomic_json(folder/'collection.json',col);cases[case]=verify(r,col,case,cfg,allowed);atomic_json(folder/'check.json',cases[case]);print(case,rid,cases[case]['histogram'],flush=True)
        for tag,change,txt in [('bad-width',{},'1 1\n'),('zero-unit',{'full_ele':True},'2 2 0\n'),('atom-range',{},'1 0 0\n'),('above-unit-limit',{'max_n_formula':[1,2,2]},'2 2 0\n'),('bad-matrix',{'formula':[[1,0],[0,0],[1,1]]},'2 2 0\n'),('empty-default',{'min_n_atoms':10,'max_n_atoms':10},None)]:
            invalid={**cfg,**change};f=w/(tag+'.yaml');f.write_text(yaml.safe_dump(invalid));ins={**assets,'config.yaml':str(f)}
            if txt is not None:p=w/(tag+'.pool');p.write_text(txt);ins['formula-pool.txt']=str(p)
            ready=svc.prepare({**job,'idempotency_key':tag,'inputs':ins});v=svc.validate(ready['id']);assert v['validation']['status']=='failed' and not v.get('exit');negative[tag]=v['validation']['message']
        atomic_json(args.out/'report.json',{'cases':cases,'negative':negative})
    finally:svc.close();svc.store.db.close()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('out',type=Path);p.add_argument('--repo',type=Path,required=True);p.add_argument('--declaration',type=Path,required=True);args=p.parse_args();args.out.mkdir(exist_ok=False);main(args)
