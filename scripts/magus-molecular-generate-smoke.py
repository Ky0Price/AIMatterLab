"""Exercise two project-bound molecular generators; independently reassemble H2O and CO2 across cell faces."""
import argparse
from hashlib import sha256
from itertools import product
import json
from pathlib import Path
import sys
import time

import numpy as np
import yaml
from ase.build import molecule
from ase.io import read,write

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker'))
from studio_worker.compute.service import Service
from studio_worker.infrastructure.util import atomic_json
from studio_worker.transport.routes import dispatch


def measurements(a,counts):
    # Explicit translated copies, not the product's covalent-radius graph or ASE minimum-image routine.
    coords=a.get_scaled_positions(wrap=True)@a.cell.array;z=a.numbers;shifts=np.array(list(product(range(-2,3),repeat=3)));images=shifts@a.cell.array
    vectors=coords[None,:,None,:]-coords[:,None,None,:]+images[None,None,:,:];d=np.linalg.norm(vectors,axis=-1);ix=np.argmin(d,axis=-1);ii,jj=np.indices(ix.shape);v=vectors[ii,jj,ix];dist=d[ii,jj,ix];h=np.where(z==1)[0];o=np.where(z==8)[0];c=np.where(z==6)[0];groups=[];bonds=[];angles=[];cross=0
    # Water: assign H to its nearest O. CO2: assign each C its two closest oxygen atoms.
    ids={k:[] for k in o}
    for i in h:ids[o[np.argmin(dist[i,o])]].append(i)
    def triple(mid,ends,name):
        nonlocal cross
        u,w=v[mid,ends];lengths=np.linalg.norm([u,w],axis=1);angle=np.degrees(np.arccos(np.clip(np.dot(u,w)/np.prod(lengths),-1,1)));reference=molecule(name);ref_mid=reference.get_chemical_symbols().index('O' if name=='H2O' else 'C');ref_ends=[i for i in range(3) if i!=ref_mid];r=reference.positions[ref_ends]-reference.positions[ref_mid];bl=np.linalg.norm(r,axis=1);ref_angle=np.degrees(np.arccos(np.clip(r[0]@r[1]/np.prod(bl),-1,1)));bonds.extend(abs(np.sort(lengths)-np.sort(bl)));angles.append(abs(angle-ref_angle));cross+=sum(np.any(shifts[ix[mid,k]]) for k in ends);groups.append([mid,*ends])
    for k,ends in ids.items():
        if ends:assert len(ends)==2;triple(k,ends,'H2O')
    assert len(groups)==counts[0]
    for k in c:triple(k,o[np.argsort(dist[k,o])[:2]],'CO2')
    assert len(c)==(counts[1] if len(counts)>1 else 0) and sorted(i for group in groups for i in group)==list(range(len(a)));nearest=min(float(dist[np.ix_(g,other)].min()) for i,g in enumerate(groups) for other in groups[:i]);return {'max_bond_error_A':float(max(bonds)),'max_angle_error_deg':float(max(angles)),'min_contact_A':nearest,'boundary_crossing_bonds':int(cross),'molecules':len(groups),'volume_A3':float(abs(np.linalg.det(a.cell.array)))}


def verify(q,root,collection,workers):
    hs={i['name']:i['sha256'] for i in collection['artifacts'] if i['hash_status']=='snapshot'};assert set(hs)=={'molecular-geometry.json',*q['files']} and all(sha256((root/n).read_bytes()).hexdigest()==h for n,h in hs.items());assert all(hs[n]==f['sha256'] for n,f in q['files'].items());a=read(root/'gen.traj',':');rows=[]
    for atoms,r in zip(a,q['frames'],strict=True):
        assert r['verified'] and r['counts']==r['expected_counts']==([3] if workers==1 else [2,2]);m=measurements(atoms,r['counts']);assert m['max_bond_error_A']<3e-6 and m['max_angle_error_deg']<.001 and abs(r['closest_distinct_block_A']-m['min_contact_A'])<2e-8 and abs(r['volume_A3']-m['volume_A3'])<1e-7 and r['max_pair_error_A']<5e-6 and r['spacegroup'] and not atoms.calc,(r,m);rows.append(m)
    assert len(rows)==8;log=(root/'log.txt').read_text();assert 'wrote 8 to gen.traj' in log and (workers==1 or 'with 2 workers and chunk_size=2' in log);return rows


def main(o):
    w=o.out/'inputs';w.mkdir();svc=Service(o.out/'worker',schedule=False);cases=[];negative={}
    try:
        dec=json.loads(o.declaration.read_text(encoding='utf-8-sig'));env=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'Molecular crystal generation','python':sys.executable,'source_root':str(o.repo),'magus_source':{k:dec[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id'];svc.register_project({'id':'molecular','name':'Molecular crystals','policy':{'engines':['magus.generate'],'environments':[env],'input_roots':[str(w)],'max_seconds':120}});names=['blocks/block-1.xyz','blocks/block-2.xyz']
        for n,s in zip(['water','carbon-dioxide'],['H2O','CO2']):write(w/(n+'.xyz'),molecule(s),format='xyz')
        for tag,workers,total,syms,group in [('water',1,9,['H','O'],1),('mixture',2,12,['H','C','O'],2)]:
            dest=o.out/tag;dest.mkdir();cfg={'structureType':'bulk','molMode':True,'symbols':syms,'formula':[1]*workers,'min_n_atoms':total,'max_n_atoms':total,'inputMols':names[:workers],'spacegroup':[group],'minVolume':215 if workers==1 else 370,'maxVolume':280 if workers==1 else 450,'distanceMatrix':[[2.25]*len(syms) for _ in syms],'threshold_mol':1.3};path=w/(tag+'.yaml');path.write_text(yaml.safe_dump(cfg));ins={'config.yaml':str(path),names[0]:str(w/'water.xyz')};params={'number':8,'workers':workers}
            if workers==2:
                pool=w/'pool.txt';pool.write_text('2\n');ins.update({names[1]:str(w/'carbon-dioxide.xyz'),'formula-pool.txt':str(pool)});params['chunk_size']=2
            spec={'engine':'magus.generate','project_id':'molecular','environment_id':env,'gpu':0,'parameters':params,'inputs':ins,'idempotency_key':tag,'max_seconds':120};draft=svc.prepare(spec);rid=draft['id'];r=svc.validate(rid);atomic_json(dest/'draft.json',r);assert r['status']=='ready',r['validation'];dispatch(svc,'POST','/api/run/submit',{'run_id':rid});end=time.monotonic()+130
            while time.monotonic()<end:
                svc.tick();r=svc.store.run(rid)
                if r['status'] in ('succeeded','failed','cancelled'):break
                time.sleep(.25)
            atomic_json(dest/'run.json',r);assert r['status']=='succeeded',(r.get('error'),r.get('exit'),r.get('output_validation'));q=r['output_validation']['molecular_geometry'];assert q['requested_groups']==[group] and [b['name'] for b in q['blocks']]==names[:workers];col=svc.collect(rid,['molecular-geometry.json',*q['files']]);atomic_json(dest/'collection.json',col);rows=verify(q,Path(r['directory'])/'results',col,workers);cases.append({'case':tag,'run_id':rid,'workers':workers,'geometry':rows,'counts':q['frames'][0]['counts'],'groups':[x['spacegroup'] for x in q['frames']],'fallbacks':sum(x['fallback'] for x in q['frames'])});atomic_json(dest/'check.json',cases[-1]);print(tag,rid,sum(m['molecules'] for m in rows),flush=True)
        for key in ['unbound','unused','wrong-formula','periodic','multiple-frames','absolute-reference']:
            c=dict(cfg);files=dict(ins)
            if key=='unbound':files.pop(names[1])
            elif key=='unused':files['blocks/extra.xyz']=str(w/'water.xyz')
            elif key=='wrong-formula':c['formula']=[1,1,1]
            elif key=='absolute-reference':c['inputMols']=[str(w/'water.xyz'),names[1]]
            else:
                a=molecule('H2O');p=w/(key+'.xyz')
                if key=='periodic':a.set_cell([8]*3);a.pbc=True
                write(p,[a,a] if key=='multiple-frames' else a,format='extxyz');files[names[0]]=str(p)
            bad=w/(key+'.yaml');bad.write_text(yaml.safe_dump(c));files['config.yaml']=str(bad);d=svc.prepare({**spec,'inputs':files,'idempotency_key':key});v=svc.validate(d['id']);assert v['validation']['status']=='failed' and not v.get('exit');negative[key]=v['validation']['message']
        atomic_json(o.out/'report.json',{'cases':cases,'negative':negative})
    finally:svc.close();svc.store.db.close()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('out',type=Path);p.add_argument('--repo',type=Path,required=True);p.add_argument('--declaration',type=Path,required=True);o=p.parse_args();o.out.mkdir(exist_ok=False);main(o)
