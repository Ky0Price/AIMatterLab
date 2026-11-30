"""Check variable-cell KIM BFGS against explicit lattice sums and direct finite differences of H(X, log F)."""
import argparse
import json
from pathlib import Path
import runpy
import sys
import time

import numpy as np
import yaml
from ase.build import bulk
from ase.io import read,write
from ase.units import GPa
from scipy.linalg import expm,logm

common=runpy.run_path(str(Path(__file__).with_name('magus-kim-smoke.py')))
SW,MORSE,energy=common['SW'],common['MORSE'],common['energy']
Service,dispatch,atomic_json=common['Service'],common['dispatch'],common['atomic_json']


def finite_enthalpy_gradient(a,origin,model,p):
    delta=common['fd_step'](a,model)
    # Native filter coordinates are X=r F^{-T}, Q=N log(F). Evaluate H directly, not via KIM's stress or forces.
    F=np.linalg.solve(origin,a.cell.array).T;X=np.linalg.solve(F,a.positions.T).T;Q=len(a)*logm(F)
    if np.iscomplexobj(Q):raise ValueError('Complex deformation logarithm in this test fixture')
    def h(x,q):
        ft=expm(q/len(a)).T;b=a.copy();b.set_cell(origin@ft);b.set_positions(x@ft)
        return energy(b,model)[0]+p*GPa*b.get_volume()
    gradient=np.zeros((len(a)+3,3))
    for i,j in np.ndindex(gradient.shape):
        vals=[]
        for sign in (-1,1):
            x=X.copy();q=Q.copy();arr=x if i<len(a) else q;arr[i if i<len(a) else i-len(a),j]+=sign*delta;vals.append(h(x,q))
        gradient[i,j]=(vals[1]-vals[0])/(2*delta)
    return float(np.linalg.norm(gradient,axis=1).max())


def verify(d,r,col):
    q=r['output_validation']['kim'];root=Path(r['directory'])/'results';checks=common['check'](q,root,col);p=q['pressure_GPa'];model=q['runtime']['model']['id'];rows=[];errors=[]
    assert q['variable_cell'] is True and q['mode']=='relax' and r['magus_runtime']['kim_cell_driver']
    for f in q['frames']:
        stem=root/'calcFold/KM'/f'frame-{f["frame"]:04d}';hist=read(stem.with_suffix('.traj'),':');lines=[l.split() for l in stem.with_suffix('.log').read_text().splitlines() if l.startswith('ObservedKIMOptimizer:')];assert len(lines)==len(hist)==f['steps']+1
        for i,(a,line) in enumerate(zip(hist,lines)):
            E=energy(a,model)[0];H=E+p*GPa*a.get_volume();norm=finite_enthalpy_gradient(a,hist[0].cell.array,model,p);errors.append(abs(norm-float(line[-1])));assert int(line[1])==i and abs(float(line[-2])-H)<6e-6 and errors[-1]<6e-6,(line,H,norm)
        assert abs(norm-f['optimizer_fmax'])<2e-7 and (norm<f['force_threshold_eV_A'])==f['converged'];res=a.get_stress()/GPa;res[:3]+=p
        assert abs(np.abs(res).max()-f['max_stress_residual_GPa'])<1e-8;delta=100*(a.get_volume()/hist[0].get_volume()-1);rows.append({'frame':f['frame'],'steps':f['steps'],'converged':f['converged'],'volume_change_percent':delta,'final_volume_A3':a.get_volume(),'max_atomic_force_eV_A':f['max_force_eV_A'],'final_generalized_force_eV_A':norm,'max_stress_residual_GPa':f['max_stress_residual_GPa'],'enthalpy_change_eV':H-(energy(hist[0],model)[0]+p*GPa*hist[0].get_volume())});assert rows[-1]['enthalpy_change_eV']<=1e-7
    return {'run_id':r['id'],'model':model,'pressure_GPa':p,'frames':rows,'states':checks['history_states'],'E_F_stress_max_errors':checks['max_independent_E_F_stress_errors'],'max_log_fmax_error_eV_A':max(errors)}


def main(o):
    w=o.out/'inputs';w.mkdir();svc=Service(o.out/'worker',schedule=False);records={};negative={}
    try:
        dec=json.loads(o.declaration.read_text(encoding='utf-8-sig'));env=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'OpenKIM cell optimization','python':sys.executable,'source_root':str(o.repo),'magus_source':{k:dec[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id'];svc.register_project({'id':'kimcell','name':'Periodic Si and Al pressure response','policy':{'engines':['magus.calculate'],'environments':[env],'input_roots':[str(w)],'max_seconds':100}})
        for symbol in ['Si','Al']:
            a=bulk(symbol,'diamond' if symbol=='Si' else 'fcc',a=5.43 if symbol=='Si' else 4.04,cubic=symbol=='Al');b=a.copy();b.positions[0]+=[.105,-.032,.055];b.set_cell(a.cell.array@[[1.034,.014,-.019],[.014,.983,.027],[-.019,.027,1.018]],scale_atoms=True);write(w/(symbol+'.traj'),[a,b])
        for label,symbol,p,steps in [('compression','Si',5,45),('tension','Si',-2,45),('short','Si',5,1),('morse','Al',3,50)]:
            d=o.out/label;d.mkdir();model=SW if symbol=='Si' else MORSE;calc={'calculator':'kim' if symbol=='Si' else 'KIM','model':model,'mode':'serial','jobPrefix':'KM','eps':.008,'maxMove':.09,'maxStep':steps};params={'mode':'relax','kim_model':model,'kim_variable_cell':True}
            if label!='compression':calc['relaxLattice']=True
            if label=='tension':params['pressure']=p
            else:calc['pressure']=p
            cfg={'symbols':[symbol],'formula':[1],'MainCalculator':calc};conf=w/(label+'.yaml');conf.write_text(yaml.safe_dump(cfg));spec={'engine':'magus.calculate','project_id':'kimcell','environment_id':env,'gpu':0,'max_seconds':100,'idempotency_key':'constant-P-'+label,'parameters':params,'inputs':{'config.yaml':str(conf),'structures.traj':str(w/(symbol+'.traj'))}}
            if o.recheck:
                evidence=o.recheck/label;r=json.loads((evidence/'run.json').read_bytes());col=json.loads((evidence/'collection.json').read_bytes());assert r['status']=='succeeded' and r['parameters']==params and r['output_validation']['kim']['pressure_GPa']==p and (Path(r['directory'])/'results/config.yaml').read_bytes()==conf.read_bytes();checks=verify(evidence,r,col);assert all(f['converged']==(steps>1) for f in checks['frames']);records[label]={**checks,'source':str(evidence)};atomic_json(d/'checks.json',records[label]);print(label,checks,flush=True);continue
            draft=svc.prepare(spec);rid=draft['id'];ready=svc.validate(rid);atomic_json(d/'draft.json',ready);assert ready['status']=='ready',ready['validation'];dispatch(svc,'POST','/api/run/submit',{'run_id':rid});deadline=time.monotonic()+110
            while time.monotonic()<deadline:
                svc.tick();r=svc.store.run(rid)
                if r['status'] in ('succeeded','failed','cancelled'):break
                time.sleep(.2)
            atomic_json(d/'run.json',r);assert r['status']=='succeeded',(rid,r.get('output_validation'),r.get('error'),r.get('exit'));q=r['output_validation']['kim'];assert q['pressure_GPa']==p;col=svc.collect(rid,['out.traj','kim-loaded.json','kim-results.json',*q['files']]);atomic_json(d/'collection.json',col);checks=verify(d,r,col);atomic_json(d/'checks.json',checks);records[label]=checks;assert all(f['converged']==(steps>1) for f in checks['frames']);print(label,checks,flush=True)
        for label,config,params2 in [('fixed-yaml',{**calc,'relaxLattice':False},params),('fixed-draft',calc,{k:v for k,v in params.items() if k!='kim_variable_cell'}),('zero-eps',{**calc,'eps':0},params)]:
            conf=w/(label+'.yaml');conf.write_text(yaml.safe_dump({**cfg,'MainCalculator':config}));bad=svc.prepare({**spec,'parameters':params2,'idempotency_key':label,'inputs':{**spec['inputs'],'config.yaml':str(conf)}});v=svc.validate(bad['id']);assert v['validation']['status']=='failed';negative[label]=v['validation']['message']
        for c,t in zip(records['compression']['frames'],records['tension']['frames']):assert c['final_volume_A3']<t['final_volume_A3']
        assert records['compression']['frames'][0]['volume_change_percent']<0<records['tension']['frames'][0]['volume_change_percent'];assert records['short']['frames'][0]['max_atomic_force_eV_A']<.008<records['short']['frames'][0]['final_generalized_force_eV_A'];atomic_json(o.out/'report.json',{'cases':records,'negative':negative})
    finally:svc.close();svc.store.db.close()

if __name__=='__main__':
    ap=argparse.ArgumentParser();ap.add_argument('out',type=Path);ap.add_argument('--recheck',type=Path,help='Recheck existing finished jobs without submitting them again');ap.add_argument('--repo',type=Path,required=True);ap.add_argument('--declaration',type=Path,required=True);o=ap.parse_args();o.out.mkdir(exist_ok=False);main(o)
