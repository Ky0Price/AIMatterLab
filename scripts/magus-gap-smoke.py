"""Consume a fitted GAP through the Worker, independently differentiate its sparse Gaussian kernel, then compare held-out LJ labels."""
import argparse
import itertools
import json
from hashlib import sha256
from pathlib import Path
import sys
import time
from xml.etree import ElementTree as ET

import numpy as np
from ase import Atoms
from ase.build import bulk
from ase.calculators.lj import LennardJones
from ase.io import read,write
from ase.units import GPa

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend/worker'))
from studio_worker.compute.service import Service
from studio_worker.transport.routes import dispatch
from studio_worker.infrastructure.util import atomic_json


def digest(p):return sha256(Path(p).read_bytes()).hexdigest()

class Kernel:
    def __init__(self,model):
        root=ET.parse(model);c=root.find('.//gpCoordinates');d=dict(t.split('=') for t in c.findtext('descriptor').split()[1:]);s=c.findall('sparseX');self.r=np.array([v.text.strip() for v in s],dtype=np.longdouble);self.w=np.array([np.longdouble(v.get('alpha'))*np.longdouble(v.get('sparseCutoff')) for v in s])*np.longdouble(c.get('signal_variance'))**2;self.theta=np.longdouble(c.findtext('theta').strip());self.cut=float(d['cutoff']);self.width=float(d['cutoff_transition_width']);self.e0=float(root.find(f'.//e0[@Z="{d["Z1"]}"]').get('value'))
    def values(self,a):
        cell=a.cell.array;xyz=a.get_scaled_positions()@cell;n=len(a);extent=np.ceil(self.cut*np.linalg.norm(np.linalg.inv(cell),axis=0)).astype(int)+1;shifts=np.array(list(itertools.product(*(range(-k,k+1) for k in extent))))@cell;vec=xyz[None,None,:,:]+shifts[:,None,None,:]-xyz[None,:,None,:];ds=np.linalg.norm(vec,axis=-1);mask=(ds>1e-8)&(ds<self.cut);_,i,j=np.nonzero(mask);r=ds[mask];v=vec[mask];u=r[:,None]-self.r;g=np.exp(-.5*(u/self.theta)**2)*self.w;value=g.sum(axis=1);der=(-g*u/self.theta**2).sum(axis=1);t=np.maximum(r-self.cut+self.width,0)*np.pi/self.width;switch=.5*(1+np.cos(t));dswitch=-.5*np.pi/self.width*np.sin(t);f=np.zeros((n,3));sites=np.full(n,self.e0);np.add.at(sites,i,np.asarray(value*switch,float));dv=np.asarray(der*switch+value*dswitch,float);force=(dv/r)[:,None]*v;np.add.at(f,i,force);np.add.at(f,j,-force);stress=(v.T@force/a.get_volume()).flat[[0,4,8,5,2,1]];return sites,f,np.array(stress),len(i)


def structures():
    def dimer(r):return Atoms('Ar2',positions=[[5,5,5],[5+r,5,5]],cell=[22]*3,pbc=True)
    d=[dimer(r) for r in (3.055,4.16,7.83,8.37,8.62)];a=bulk('Ar','fcc',a=5.51,cubic=True);b=a.copy();b.set_cell([[5.58,0,0],[.18,5.42,0],[-.12,.17,5.48]],scale_atoms=True);b.positions[0]+=[.13,-.11,.175];c=b[[1,3,0,2]];c.positions[0]+=c.cell[1];return {'dimers':d,'bulk':[a,b,c,b.repeat((2,1,1))]}


def main(o):
    w=o.out/'inputs';w.mkdir();proof=json.loads((o.fit/'fit.json').read_bytes());model=w/'argon-trained.xml';model.write_bytes((o.fit/'radial.xml').read_bytes());assert digest(model)==proof['model_sha256'] and digest(o.fit/'train.xyz')==proof['training_sha256'] and digest(o.fit/'fit.log')==proof['log_sha256'];kernel=Kernel(model);train=read(o.fit/'train.xyz',':');assert len(train)==59 and all(len(a)==2 for a in train);rtrain=np.array([a.get_distance(0,1) for a in train]);inputs=structures();assert min(abs(a.get_distance(0,1)-rtrain).min() for a in inputs['dimers'])>1e-4
    cases={};negative={};svc=Service(o.out/'worker',schedule=False)
    try:
        dec=json.loads(o.declaration.read_text(encoding='utf-8-sig'));env=dispatch(svc,'POST','/api/tool-magus/environment',{'name':'Radial GAP CPU','source_root':str(o.repo),'python':sys.executable,'magus_source':{k:dec[k] for k in ('source_commit','manifest_sha256','declaration_sha256','files')}},admin=True)['environment_id'];svc.register_project({'id':'gap-inference','name':'Held-out radial GAP','policy':{'engines':['magus.calculate'],'environments':[env],'input_roots':[str(w)],'max_seconds':120}});cfg=w/'input.yaml';cfg.write_text('symbols: [Ar]\nformula: [1]\nMainCalculator: {calculator: quip, jobPrefix: QP, mode: serial, pressure: 2}\n');deck=w/'quip.yaml';deck.write_text('args_str: IP GAP\nparam_filename: inputFold/QP/gap.xml\n');base={'project_id':'gap-inference','environment_id':env,'engine':'magus.calculate','gpu':0,'max_seconds':120,'parameters':{'mode':'scf'}}
        for name,frames in inputs.items():
            d=o.out/name;d.mkdir();path=w/(name+'.traj');write(path,frames);ins={'config.yaml':str(cfg),'structures.traj':str(path),'inputFold/QP/quip.yaml':str(deck),'inputFold/QP/gap.xml':str(model)};rid=svc.prepare({**base,'inputs':ins,'idempotency_key':'gap-heldout-'+name})['id'];ready=svc.validate(rid);atomic_json(d/'draft.json',ready);assert ready['status']=='ready',ready['validation'];dispatch(svc,'POST','/api/run/submit',{'run_id':rid});end=time.monotonic()+125
            while time.monotonic()<end:
                svc.tick();r=svc.store.run(rid)
                if r['status'] in ('failed','succeeded','cancelled'):break
                time.sleep(.15)
            atomic_json(d/'run.json',r);assert r['status']=='succeeded',(rid,r.get('output_validation'),r.get('exit'));root=Path(r['directory'])/'results';q=r['output_validation']['quip'];assert q['model_family']=='gap-distance-2b' and q['model_sha256']==proof['model_sha256'] and q['sparse_count']==36 and q['nonzero_weights']==36;col=svc.collect(rid,['out.traj','gap-loaded.json','gap-results.json',*ins]);hs={a['name']:a['sha256'] for a in col['artifacts'] if a['hash_status']=='snapshot'};assert len(hs)==7 and all(digest(root/k)==v for k,v in hs.items());atomic_json(d/'collection.json',col);errs=[];refdif=[];kernel_fd=[];rows=[];force_dif=[];stress_dif=[]
            for i,(a,b,row) in enumerate(zip(frames,read(root/'out.traj',':'),q['frames'],strict=True)):
                site,f,s,pairs=kernel.values(a);e=site.sum();err=[abs(e-row['energy_eV']),np.abs(site-row['site_eV']).max(),np.abs(f-b.info['forces']).max(),np.abs(s-b.info['stress']).max(),abs((e+2*GPa*a.get_volume())/len(a)-b.info['enthalpy'])];errs.append(err);assert np.all(np.array(err)<[1e-8,1e-9,1e-8,1e-9,1e-8]),(i,err);a.calc=LennardJones(epsilon=.0103,sigma=3.4,rc=8.5,ro=7.5,smooth=True);de=(e-a.get_potential_energy())/len(a);df=np.asarray(b.info['forces'])-a.get_forces();ds=np.asarray(b.info['stress'])-a.get_stress();force_dif.extend(df.ravel());stress_dif.extend(ds);refdif.append(de);rows.append({'E_eV':row['energy_eV'],'directed_neighbor_pairs':pairs,'LJ_E_eV':a.get_potential_energy(),'LJ_max_force_error':float(abs(df).max())})
                if (name,i) in [('dimers',2),('bulk',1)]:
                    dx=2e-5;fd=[]
                    for component in ['fx','xx','yz']:
                        values=[]
                        for sign in (-1,1):
                            t=a.copy();strain=np.eye(3)
                            if component=='fx':t.positions[0,0]+=sign*dx
                            elif component=='xx':strain[0,0]+=sign*dx
                            else:strain[1,2]=strain[2,1]=sign*dx/2
                            if component!='fx':t.set_cell(a.cell.array@strain,scale_atoms=True)
                            values.append(float(kernel.values(t)[0].sum()))
                        fd.append((values[1]-values[0])/(2*dx)*(-1 if component=='fx' else 1/a.get_volume()))
                    delta=np.abs(fd-np.array([f[0,0],s[0],s[3]]));assert delta.max()<1e-7;kernel_fd.append(delta.tolist())
            if name=='dimers':assert rows[-1]['E_eV']==0 and rows[-1]['directed_neighbor_pairs']==0 and abs(rows[0]['E_eV'])>.01
            else:assert abs(rows[2]['E_eV']-rows[1]['E_eV'])<1e-8 and abs(rows[3]['E_eV']-2*rows[1]['E_eV'])<1e-8
            rmse=lambda x:float(np.sqrt(np.mean(np.square(x))));cases[name]={'id':rid,'model_sha256':q['model_sha256'],'kernel_max_E_site_F_stress_H':np.max(errs,axis=0).tolist(),'FD_errors_Fx_sxx_syz':kernel_fd,'LJ_RMSE_E_eV_atom':rmse(refdif),'LJ_RMSE_F_components_eV_A':rmse(force_dif),'LJ_RMSE_stress_eV_A3':rmse(stress_dif),'frames':rows,'files':len(hs)};atomic_json(d/'checks.json',cases[name]);print(name,cases[name],flush=True)
        for key in ('sidecar','missing-point','SOAP','wrong-element','unfitted'):
            t=ET.parse(model);c=t.find('.//gpCoordinates');p=w/(key+'.xml')
            if key=='sidecar':c.set('sparseX_filename','other.sparseX')
            elif key=='missing-point':c.remove(c.findall('sparseX')[-1])
            elif key=='SOAP':c.find('descriptor').text=c.findtext('descriptor').replace('distance_2b','soap')
            elif key=='wrong-element':c.find('descriptor').text=c.findtext('descriptor').replace('=18','=14')
            else:t.find('.//gpSparse').set('fitted','F')
            t.write(p,encoding='us-ascii');rid=svc.prepare({**base,'inputs':{**ins,'inputFold/QP/gap.xml':str(p)},'idempotency_key':'gap-invalid-'+key})['id'];bad=svc.validate(rid);assert bad['validation']['status']=='failed' and not bad.get('exit');negative[key]=bad['validation']['message']
        atomic_json(o.out/'report.json',{'external_fit':proof,'cases':cases,'negative':negative})
    finally:svc.close();svc.store.db.close()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('out',type=Path);p.add_argument('--fit',type=Path,required=True);p.add_argument('--repo',type=Path,required=True);p.add_argument('--declaration',type=Path,required=True);o=p.parse_args();o.out.mkdir(exist_ok=False);main(o)
