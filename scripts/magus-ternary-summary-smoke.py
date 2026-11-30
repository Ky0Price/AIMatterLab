"""Calculate Cu/Ag/Au bulk structures and summarize their common-pressure enthalpies through independent project jobs."""
import argparse
import itertools
import json
import sys
import time
from hashlib import sha256
from pathlib import Path

import numpy as np
import yaml
from ase.build import bulk
from ase.calculators.emt import EMT
from ase.io import read,write
from ase.units import GPa

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker'))
from studio_worker.compute.service import Service
from studio_worker.transport.routes import dispatch
from studio_worker.infrastructure.util import atomic_json

ELEMENTS=['Cu','Ag','Au']

def calculate_frames():
    refs=[bulk(s,'fcc',a=v,cubic=True) for s,v in zip(ELEMENTS,[3.60,4.07,4.06])];near=refs[0].copy();near.positions[0,0]+=.012;high=refs[0].copy();high.positions[0,0]+=.25;refs.extend([near,high]);alloys=[]
    for counts in [(2,2,0),(2,0,2),(0,2,2),(2,1,1),(1,2,1),(1,1,2),(1,0,3),(3,0,1)]:
        v=np.dot(counts,[3.60,4.07,4.06])/4;a=bulk('Cu','fcc',a=v,cubic=True);a.set_chemical_symbols(np.repeat(ELEMENTS,counts).tolist());b=a.copy();b.set_cell([[v,0,0],[.10,v,0],[.08,-.11,v]],scale_atoms=True);b.positions[0,1]+=.16;alloys.extend([a,b])
    alloys.append(alloys[6].copy());return refs,alloys


def simplex_check(rows,elements):
    # Enumerate every nondegenerate triangle. Barycentric weights include pure points and edges.
    xs=np.array([r['counts'] for r in rows],float);xs/=xs.sum(axis=1)[:,None];hs=np.array([r['enthalpy'] for r in rows]);planes=[]
    for ids in itertools.combinations(range(len(rows)),3):
        ids=list(ids);m=xs[ids].T
        if abs(np.linalg.det(m))>1e-10:planes.append((np.linalg.inv(m),hs[ids]))
    gap=[h-min(float(w@e) for inv,e in planes if np.min(w:=inv@x)>=-1e-11) for h,x in zip(hs,xs)];err=max(abs(v-r['raw_ehull']) for v,r in zip(gap,rows));assert err<1e-10 and max(gap)>.01;clipped=[r for r in rows if r['native_ehull']==0 and r['raw_ehull']>1e-6];assert clipped and all(r['raw_ehull']<.001 for r in clipped);return {'max_triangle_gap_error':err,'triangles_enumerated':len(planes),'max_ehull_eV_atom':max(gap),'positive_native_zero':[{k:r[k] for k in ('source','frame','formula','raw_ehull')} for r in clipped]}


def main(o):
    w=o.out/'inputs';w.mkdir();svc=Service(o.out/'worker',schedule=False);cases={};negative={}
    try:
        dec=json.loads(o.declaration.read_text(encoding='utf-8-sig'));env=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'Ternary phase analysis','source_root':str(o.repo),'python':sys.executable,'magus_source':{k:dec[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id'];svc.register_project({'id':'ternary','name':'Cu Ag Au ternary diagram','policy':{'environments':[env],'engines':['magus.summary','magus.calculate'],'input_roots':[str(w)],'max_seconds':150}});base={'project_id':'ternary','environment_id':env,'gpu':0,'max_seconds':150}
        def execute(key,engine,inputs,p):
            d=o.out/key;d.mkdir();rid=svc.prepare({**base,'engine':engine,'idempotency_key':'ternary-'+key,'inputs':inputs,'parameters':p})['id'];r=svc.validate(rid);atomic_json(d/'draft.json',r);assert r['status']=='ready',r['validation'];dispatch(svc,'POST','/api/run/submit',{'run_id':rid});until=time.monotonic()+155
            while time.monotonic()<until:
                svc.tick();r=svc.store.run(rid)
                if r['status'] in ('succeeded','failed','cancelled'):break
                time.sleep(.18)
            atomic_json(d/'run.json',r);assert r['status']=='succeeded',(r['id'],r.get('output_validation'),r.get('exit'));return r,Path(r['directory'])/'results'
        cfg=w/'input.yaml';cfg.write_text(yaml.safe_dump({'symbols':ELEMENTS,'formula':[1,1,1],'MainCalculator':{'calculator':'emt','jobPrefix':'EMT','mode':'serial','pressure':2}}));deck=w/'emt.yaml';deck.write_text('{}\n');sources={};allframes={}
        for key,frames in zip(('pure','alloy'),calculate_frames()):
            if o.reuse_labels:
                prev=o.reuse_labels/key;r=json.loads((prev/'run.json').read_bytes());assert r['status']=='succeeded' and r['engine']=='magus.calculate' and r['environment_id']==env;root=Path(r['directory'])/'results';col=json.loads((prev/'collection.json').read_bytes());(o.out/key).mkdir()
            else:
                src=w/(key+'-geometry.traj');write(src,frames);r,root=execute(key,'magus.calculate',{'config.yaml':str(cfg),'inputFold/EMT/emt.yaml':str(deck),'structures.traj':str(src)},{'mode':'scf'});col=svc.collect(r['id'],['out.traj'])
            f=key+'.traj';asset=next(a for a in col['artifacts'] if a['name']=='out.traj');p=w/f;p.write_bytes((root/'out.traj').read_bytes());assert sha256(p.read_bytes()).hexdigest()==asset['sha256'];sources[f]=str(p);allframes[f]=read(p,':');errs=[]
            for a,b in zip(frames,allframes[f],strict=True):
                a.calc=EMT();h=(a.get_potential_energy()+2*GPa*a.get_volume())/len(a);errs.append(abs(h-b.info['enthalpy']));assert errs[-1]<1e-7
            cases[key]={'run_id':r['id'],'out_sha256':asset['sha256'],'frames':len(frames),'max_H_error':max(errs)};atomic_json(o.out/key/'collection.json',col);print(key,cases[key],flush=True)
        params={'var':True,'ternary_hull':True,'boundary':ELEMENTS,'save':True,'show_number':12,'prec':.05};rankings=[]
        for key,p in [('ascending',params),('descending',{**params,'reverse':True,'save':False,'show_number':7,'boundary':ELEMENTS[::-1]})]:
            r,root=execute(key,'magus.summary',sources,p);q=r['output_validation']['ternary_summary'];assert q['elements']==p['boundary'] and q['shown']==p['show_number'] and all(q['inputs'][k+'.traj']['sha256']==cases[k]['out_sha256'] for k in ('pure','alloy'));rows=q['rows'];assert len(rows)==sum(map(len,allframes.values()));checks=simplex_check(rows,p['boundary']);coords=[(k,i) for k in sorted(allframes) for i in range(len(allframes[k]))];indices=[(row['source'],row['frame']) for row in rows];rankings.append(indices);assert set(indices)==set(coords);assert all((r0['export'] is not None)==(p['save'] and r0['rank']<=q['shown']) for r0 in rows);expected=sorted(rows,key=lambda t:(t['native_ehull'],t['enthalpy']),reverse=p.get('reverse',False));assert [v['rank'] for v in expected]==list(range(1,len(rows)+1));col=svc.collect(r['id'],list(r['output_validation']['artifacts']));hashed={a['name']:a['sha256'] for a in col['artifacts'] if a['hash_status']=='snapshot'};assert set(hashed)==set(r['output_validation']['artifacts']) and all(sha256((root/k).read_bytes()).hexdigest()==v for k,v in hashed.items());atomic_json(o.out/key/'collection.json',col);cases[key]={'run_id':r['id'],'vertices':sum(v['vertex'] for v in rows),'facets':len(q['facets_by_rank']),'files':len(hashed),'exports':sum(bool(v['export']) for v in rows),'input_count':len(rows),'native_lp_max':q['max_lp_difference'],**checks};print(key,cases[key],flush=True)
        assert rankings[0]==rankings[1][::-1]
        for key in ('missing-endmember','unlabeled','wrong-element'):
            bad=w/(key+'.traj');a=allframes['pure.traj'][0].copy()
            if key=='missing-endmember':write(bad,allframes['alloy.traj'])
            elif key=='unlabeled':a.info.pop('enthalpy');write(bad,[a,*allframes['pure.traj']])
            else:a[0].symbol='Si';write(bad,[a,*allframes['pure.traj']])
            rid=svc.prepare({**base,'engine':'magus.summary','idempotency_key':'ternary-'+key,'inputs':{'structures.traj':str(bad)},'parameters':params})['id'];r=svc.validate(rid);assert r['validation']['status']=='failed' and not r.get('exit');negative[key]=r['validation']['message']
        atomic_json(o.out/'report.json',{'cases':cases,'negative':negative,'reversed_ranking':True})
    finally:svc.close();svc.store.db.close()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('out',type=Path);p.add_argument('--reuse-labels',type=Path,help='Verify completed producer outputs instead of rerunning calculations');p.add_argument('--repo',type=Path,required=True);p.add_argument('--declaration',type=Path,required=True);o=p.parse_args();o.out.mkdir(exist_ok=False);main(o)
