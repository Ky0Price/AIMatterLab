"""Exercise native serial and two-worker layer generation; remeasure collected coordinates, including symmetry orbits."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import sys
import time

import numpy as np
from scipy.optimize import linear_sum_assignment
import spglib
import yaml
from ase.io import read

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker'))
from studio_worker.compute.service import Service
from studio_worker.transport.routes import dispatch
from studio_worker.infrastructure.util import atomic_json


def verify(q,root,collection):
    hashes={x['name']:x['sha256'] for x in collection['artifacts'] if x['hash_status']=='snapshot'}
    assert set(hashes)=={'gen.traj','log.txt','layer-geometry.json',q['pool']} and all(sha256((root/n).read_bytes()).hexdigest()==v for n,v in hashes.items());assert all(hashes[n]==q['files'][n]['sha256'] for n in hashes if n in q['files'])
    atoms=read(root/'gen.traj',':');plane=q['group_family']=='plane';assert len(atoms)==len(q['frames'])==8;rows=[];orbits=0;max_error=0
    for a,r in zip(atoms,q['frames']):
        assert a.symbols.count('B')==a.symbols.count('N')==(2 if plane else 3);u,v,w=a.cell.array;area=np.linalg.norm(np.cross(u,v));unit=np.cross(u,v)/area;h=abs(w@unit);z=a.positions@unit
        # Independently measure thickness with fractional coordinates, without wrapping the aperiodic axis.
        t=float(np.ptp(np.linalg.solve(a.cell.array.T,a.positions.T)[2])*abs(np.linalg.det(a.cell.array))/area);assert np.allclose([area,h,t,h-t],[r['area_A2'],r['height_A'],r['thickness_A'],r['gap_A']],rtol=0,atol=2e-7)
        f=a.get_scaled_positions();ds=spglib.get_symmetry_layerdataset((a.cell.array,f,a.numbers),aperiodic_dir=2,symprec=q['symprec_A']);assert ds and ds.number==r['detected_layer_group'] and ds.international==r['symbol'];cnt=0
        for rot,tr in zip(ds.rotations,ds.translations):
            trial=f@rot.T+tr
            for species in np.unique(a.numbers):
                x=trial[a.numbers==species];y=f[a.numbers==species];delta=x[:,None,:]-y[None,:,:];delta[:,:,:2]-=np.rint(delta[:,:,:2]);dist=np.linalg.norm(delta@a.cell.array,axis=2);ii,jj=linear_sum_assignment(dist);err=float(dist[ii,jj].max());assert err<.004,err;max_error=max(max_error,err);cnt+=len(ii)
        orbits+=cnt;rows.append({'atoms':len(a),'group':f'{ds.number} {ds.international}','height_A':h,'gap_A':h-t,'thickness_A':t,'area_A2':area,'operations':len(ds.rotations),'fallback':r['fallback']})
    return {'frames':rows,'atom_symmetry_matches':orbits,'max_symmetry_match_A':max_error}


def run(o):
    w=o.out/'inputs';w.mkdir();svc=Service(o.out/'worker',schedule=False);rows=[]
    try:
        d=json.loads(o.declaration.read_text(encoding='utf-8-sig'));env=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'Native atomic layers','python':sys.executable,'source_root':str(o.repo),'magus_source':{k:d[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id'];svc.register_project({'id':'bn-layers','name':'BN plane and layer groups','policy':{'engines':['magus.generate'],'environments':[env],'input_roots':[str(w)],'max_seconds':120}})
        for family,workers,group,height,n in [('plane',1,2,16.,4),('layer',2,2,22.,6)]:
            dest=o.out/family;dest.mkdir();cfg={'structureType':'layer','dimension':2,'spg_type':family,'formulaType':'fix','symbols':['B','N'],'formula':[1,1],'min_n_atoms':n,'max_n_atoms':n,'spacegroup':[group],'min_thickness':1 if workers==1 else 2,'max_thickness':3 if workers==1 else 5,'thickness_tolerance':2,'vacuum_thickness':height,'volRatio':3,'dRatio':.65};(w/(family+'.yaml')).write_text(yaml.safe_dump(cfg));inputs={'config.yaml':str(w/(family+'.yaml'))};params={'number':8,'workers':workers}
            if workers==2:
                (w/'pool.txt').write_text('3\n');inputs['formula-pool.txt']=str(w/'pool.txt');params['chunk_size']=2
            spec={'engine':'magus.generate','project_id':'bn-layers','environment_id':env,'idempotency_key':family,'max_seconds':120,'gpu':0,'parameters':params,'inputs':inputs};draft=svc.prepare(spec);rid=draft['id'];ready=svc.validate(rid);assert ready['status']=='ready',ready['validation'];atomic_json(dest/'draft.json',ready);dispatch(svc,'POST','/api/run/submit',{'run_id':rid});end=time.monotonic()+130
            while time.monotonic()<end:
                svc.tick();r=svc.store.run(rid)
                if r['status'] in ('succeeded','failed','cancelled'):break
                time.sleep(.25)
            atomic_json(dest/'run.json',r);assert r['status']=='succeeded',(r['id'],r.get('error'),r.get('output_validation'));q=r['output_validation']['layer_geometry'];assert q['group_family']==family and q['group_numbers']==[group] and q['cell_height_setting_A']==height;col=svc.collect(rid,['layer-geometry.json','gen.traj',q['pool'],'log.txt']);atomic_json(dest/'collection.json',col);checks=verify(q,Path(r['directory'])/'results',col);atomic_json(dest/'check.json',checks);row={'kind':family,'run_id':rid,'workers':workers,**checks};rows.append(row);print(family,rid,[(x['group'],round(x['thickness_A'],3)) for x in checks['frames']],flush=True)
        assert min(x['gap_A'] for x in rows[0]['frames'])>15.99 and max(x['thickness_A'] for x in rows[1]['frames'])>.05
        (w/'bad.yaml').write_text(yaml.safe_dump({**cfg,'spg_type':'plane','spacegroup':[2,18]}));bad=svc.prepare({**spec,'idempotency_key':'bad-group','inputs':{**inputs,'config.yaml':str(w/'bad.yaml')}});bad=svc.validate(bad['id']);assert bad['validation']['status']=='failed' and '1 to 17' in str(bad['validation']);atomic_json(o.out/'report.json',{'cases':rows,'rejected':bad['validation']})
    finally:svc.close();svc.store.db.close()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('out',type=Path);p.add_argument('--repo',type=Path,required=True);p.add_argument('--declaration',type=Path,required=True);o=p.parse_args();o.out.mkdir(exist_ok=False);run(o)
