"""Run two native generations; independently verify candidate labels, stop decisions, lineage and enthalpy ranks."""
import argparse
from hashlib import sha256
from itertools import product
import json
from pathlib import Path
import runpy
import sys
import time

import numpy as np
import yaml
from ase.io import read
from ase.units import GPa

common=runpy.run_path(str(Path(__file__).with_name('magus-kim-smoke.py')));energy=common['energy'];SW=common['SW'];MORSE=common['MORSE'];atomic_json=common['atomic_json'];Service=common['Service'];dispatch=common['dispatch']
generalized=runpy.run_path(str(Path(__file__).with_name('magus-kim-cell-smoke.py')))['finite_enthalpy_gradient']


def reference(a,model):
    d=common['fd_step'](a,model);e=energy(a,model)[0];f=np.zeros((len(a),3));s=[]
    for i,j in np.ndindex(f.shape):
        b=a.copy();c=a.copy();b.positions[i,j]-=d;c.positions[i,j]+=d;f[i,j]=-(energy(c,model)[0]-energy(b,model)[0])/(2*d)
    for i,j in [(0,0),(1,1),(2,2),(1,2),(0,2),(0,1)]:
        vals=[]
        for sign in [-1,1]:
            b=a.copy();strain=np.eye(3);strain[i,j]+=sign*d/(1 if i==j else 2)
            if i!=j:strain[j,i]+=sign*d/2
            b.set_cell(a.cell.array@strain,scale_atoms=True);vals.append(energy(b,model)[0])
        s.append((vals[1]-vals[0])/(2*d*a.get_volume()))
    return e,f,np.array(s)


def verify(root,q,col):
    hs={a['name']:a['sha256'] for a in col['artifacts'] if a['hash_status']=='snapshot'};assert set(hs)==set(q['files'])|{'kim-search.json'};assert all(sha256((root/n).read_bytes()).hexdigest()==h for n,h in hs.items());assert all(v['sha256']==hs[k] for k,v in q['files'].items());assert q['final_sha256']==hs['results/gen2.traj'] and q['config_sha256']==sha256((root/'config.yaml').read_bytes()).hexdigest();assert all(sha256(Path(q['runtime'][k]['path']).read_bytes()).hexdigest()==q['runtime'][k]['sha256'] for k in ('model','driver'))
    rows=[];errors=[];old=set();enthalpies={};best=[];p=q['pressure_GPa'];model=q['runtime']['model']['id'];pop=lambda kind,n='':[x.info['identity'] for x in read(root/f'results/{kind}{n}.traj',':')];assert len(q['generations'])==2
    for g in q['generations']:
        n=g['generation'];raw=read(root/f'results/raw{n}.traj',':');init=read(root/f'results/init{n}.traj',':');assert len(init)==len(raw)==len(g['candidates']);events=json.loads((root/f'results/selection{n}.json').read_bytes())['events'];assert events==g['events']
        for a,c,source in zip(raw,g['candidates'],init):
            k=c['id'];assert k==a.info['identity']==source.info['identity'] and c['parents']==(source.info.get('parents') or []) and set(c['parents'])<=old
            hist=read(root/c['history'],':');assert len(hist)==c['steps']+1;end=hist[-1];e,f,s=reference(a,model);h=(e+p*GPa*a.get_volume())/len(a);assert abs(h-c['enthalpy_eV_atom'])<1e-8;fm=float(np.max(np.linalg.norm(f,axis=1)));norm=generalized(a,hist[0].cell.array,model,p) if q['variable_cell'] else fm;assert abs(norm-c['optimizer_fmax'])<3e-6 and (norm<q['force_threshold_eV_A'])==c['converged'];enthalpies[k]=h
            err=[abs(e-c['energy_eV']),float(np.max(abs(f-a.info['forces']))),float(np.max(abs(s-a.info['stress']))),abs(norm-c['optimizer_fmax'])];assert np.all(np.array(err)<[1e-7,2e-6,1e-6,3e-6]),(k,err);errors.append(err);rows.append({'id':k,'generation':n,'formula':c['formula'],'parents':c['parents'],'origin':c['origin'],'steps':c['steps'],'converged':c['converged'],'enthalpy_eV_atom':h,'optimizer_fmax':norm,'volume_change_pct':100*(end.get_volume()/hist[0].get_volume()-1)})
        gen=pop('gen',n);good=pop('good',n);keep=pop('keep',n);assert (gen,good,keep)==(g['population'],g['good'],g['keep']);best_n=g['best'];assert set(best_n)<=set(good) and all(abs(enthalpies[k]-min(enthalpies[x] for x in good))<1e-9 for k in best_n);assert len(best_n)>0;best.extend(best_n);replacement={v['identity']:v['representative'] for v in events if v['stage']=='good' and v['reason']=='duplicate'};old=set(keep)|{replacement.get(k,k) for k in gen}
    assert best==q['best']==pop('best') and any(r['parents'] for r in rows if r['generation']==2);return {'candidates':rows,'best':best,'checked_files':len(hs),'converged':sum(r['converged'] for r in rows),'max_E_F_stress_gradient_errors':np.max(errors,axis=0).tolist()}


def main(o):
    w=o.out/'inputs';w.mkdir();svc=Service(o.out/'worker',schedule=False)
    try:
        dec=json.loads(o.declaration.read_text(encoding='utf-8-sig'));env=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'KIM structural search','python':sys.executable,'source_root':str(o.repo),'magus_source':{k:dec[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id'];svc.register_project({'id':'ks','name':'Independent KIM search','policy':{'engines':['magus.search'],'environments':[env],'input_roots':[str(w)],'max_seconds':240}})
        variable=o.mode=='variable';si=o.element=='Si';model=SW if si else MORSE;params={'kim_model':model,**({'kim_variable_cell':True} if variable else {})};cfg={'symbols':[o.element],'formula':[2],'min_n_atoms':2,'max_n_atoms':2,'spacegroup':[1],'minVolume':34 if si else 28,'maxVolume':52 if si else 41,'dRatio':.8,'volRatio':2,'popSize':4,'saveGood':2,'initSize':3,'numGen':2,'randRatio':.25,'MainCalculator':{'calculator':'kim' if si else 'KIM','model':model,'jobPrefix':'KM','mode':'serial','relaxLattice':variable,'eps':.06,'maxStep':o.steps,'maxMove':.1,'pressure':3}};conf=w/'search.yaml';conf.write_text(yaml.safe_dump(cfg));spec={'engine':'magus.search','project_id':'ks','environment_id':env,'gpu':0,'idempotency_key':'search-with-'+o.mode,'max_seconds':240,'inputs':{'config.yaml':str(conf)},'parameters':params};draft=svc.prepare(spec);rid=draft['id'];ready=svc.validate(rid);atomic_json(o.out/'draft.json',ready);assert ready['status']=='ready',ready['validation'];dispatch(svc,'POST','/api/run/submit',{'run_id':rid});end=time.monotonic()+255
        while time.monotonic()<end:
            svc.tick();r=svc.store.run(rid)
            if r['status'] in ('succeeded','failed','cancelled'):break
            time.sleep(.3)
        atomic_json(o.out/'run.json',r);assert r['status']=='succeeded',(rid,r.get('output_validation'),r.get('exit'),r.get('error'));q=r['output_validation']['kim_search'];assert q['variable_cell']==variable and q['runtime']['model']['id']==model;root=Path(r['directory'])/'results';col=svc.collect(rid,['kim-search.json',*q['files']]);atomic_json(o.out/'collection.json',col);checks=verify(root,q,col);assert not variable or any(abs(v['volume_change_pct'])>.01 for v in checks['candidates']);assert o.steps>1 or checks['converged']<len(checks['candidates']);atomic_json(o.out/'report.json',{'run_id':rid,'checks':checks,'mode':o.mode,'model':model,'max_steps':o.steps});print(rid,checks,flush=True)
    finally:svc.close();svc.store.db.close()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('out',type=Path);p.add_argument('--mode',choices=['fixed','variable'],required=True);p.add_argument('--element',choices=['Si','Al'],required=True);p.add_argument('--steps',type=int,required=True);p.add_argument('--declaration',required=True,type=Path);p.add_argument('--repo',required=True,type=Path);o=p.parse_args();o.out.mkdir(exist_ok=False);main(o)
